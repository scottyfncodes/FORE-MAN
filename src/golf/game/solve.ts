import { predict, solveAim } from '../sim/aim';
import { BALLS, type BallId } from '../sim/balls';
import { DEG } from '../sim/math';
import { NO_MODS, type Shot, type ShotMods, type WeakPoint, type World } from '../sim/world';
import { powerFor } from './controls';

export interface AimedShot {
  shot: Shot;
  /** The ball reaches the target at this power. When false it falls short, flying its furthest. */
  reach: boolean;
}

/**
 * The shot that sends the ball through a target point at the power a pull
 * gives: the flattest flight that gets there. Too soft to get there, it flies
 * at its furthest angle so the guide shows it dropping short.
 */
export function shotAt(world: World, ball: BallId, target: { x: number; y: number; z: number }, pull: number, mods: ShotMods = NO_MODS): AimedShot {
  const power = powerFor(pull);
  const s = solveAim(world, ball, target, power, mods);
  if (s && s.pitch <= 60) return { shot: s, reach: true };
  const tee = world.info.tee;
  const yaw = Math.atan2(target.x - tee.x, tee.z - target.z) / DEG;
  return { shot: { ball, yaw, pitch: 38, power }, reach: false };
}

/** A view ray: where it starts and its (unit) direction. */
export interface Ray {
  ox: number;
  oy: number;
  oz: number;
  dx: number;
  dy: number;
  dz: number;
}

/** Half the thickness of an outside wall: how far back from the inside face an opening is. */
const OPENING_BACK = 0.15;

/**
 * What the player means by a touch: the first solid thing along the view ray,
 * or the lawn. A ray that goes in through an opening (a window, the door, a
 * hole a ball has made) means the opening itself: the shot is meant to go
 * through it, so it aims there, not at whatever the ray finds deep inside the
 * house (a floor, the far wall, the ground under the house), which the flight
 * from the tee would only reach by going through the wall below.
 */
export function pickTarget(world: World, r: Ray): { x: number; y: number; z: number } | null {
  const box = world.info.interior;
  let opening: { x: number; y: number; z: number } | null = null;
  for (let t = 1; t < 90; t += 0.08) {
    const x = r.ox + r.dx * t;
    const y = r.oy + r.dy * t;
    const z = r.oz + r.dz * t;
    if (y <= 0.05) return opening ?? { x, y: 0.12, z };
    const c = world.contactAt(x, y, z, 0.03);
    if (c) return opening ?? { x: c.px + c.nx * 0.02, y: c.py + c.ny * 0.02, z: c.pz + c.nz * 0.02 };
    if (!opening && x > box.minX && x < box.maxX && y > box.minY && y < box.maxY && z > box.minZ && z < box.maxZ) {
      const back = t - OPENING_BACK;
      opening = { x: r.ox + r.dx * back, y: r.oy + r.dy * back, z: r.oz + r.dz * back };
    }
  }
  return opening;
}

/**
 * The weak points a shot from the tee can actually get to, best for the roof
 * first: the flight aimed at each one has to touch it, or the patch of wall
 * around it, before anything else. A spot hidden behind a corner or seen
 * edge-on is no use to point at.
 */
export function reachableWeakPoints(world: World, max = 3): CaddieSpot[] {
  const job = reachableWeakPointsSteps(world, max);
  for (;;) {
    const r = job.next();
    if (r.done) return r.value;
  }
}

/** A spot the caddie can point at, and what a full shot there knocks out. */
export interface CaddieSpot extends WeakPoint {
  /** What the ball knocks out where it lands (World.impactPatch). */
  patch: number[];
}

/**
 * reachableWeakPoints in small steps (see World.weakPointsSteps). The house's
 * best dozen, in the house's own order (roof first), are each played out as
 * the standard ball at a full pull: it has to land on the spot, or the patch
 * around it, and land square enough to knock out at least half of that patch.
 * A spot the tee can only graze is no use to point at.
 */
export function* reachableWeakPointsSteps(world: World, max = 3): Generator<void, CaddieSpot[], void> {
  const ranked = yield* world.weakPointsSteps(12);
  const out: CaddieSpot[] = [];
  const reach = world.punch > 1 ? 0.46 * world.punch * 0.55 : 0.35;
  for (const wp of ranked) {
    if (out.length >= max) break;
    const p = world.parts[wp.part];
    if (!p) continue;
    const aimed = shotAt(world, 'standard', p, 1);
    if (!aimed.reach) continue;
    const pr = predict(world, aimed.shot);
    const c = pr.contact;
    const v = pr.velocity;
    if (c && v && Math.hypot(c.px - p.x, c.py - p.y, c.pz - p.z) <= reach) {
      const patch = world.impactPatch(c, v.x, v.y, v.z, BALLS.standard);
      if (patch.length && patch.length * 2 >= world.punchPatch(c.part.id).length) out.push({ ...wp, patch });
    }
    yield;
  }
  return out;
}
