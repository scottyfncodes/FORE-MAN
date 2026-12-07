import { predict, solveAim, type Prediction } from '../sim/aim';
import { BALLS, type BallDef, type BallId } from '../sim/balls';
import { DEG } from '../sim/math';
import { NO_MODS, isRoofSection, type Shot, type ShotMods, type WeakPoint, type World } from '../sim/world';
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
export function reachableWeakPoints(world: World, max = 3, mods: ShotMods = NO_MODS): CaddieSpot[] {
  const job = reachableWeakPointsSteps(world, max, mods);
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
 * A spot the tee can only graze is no use to point at. The ones left are then
 * judged again, by World.forecast on the patch that shot really knocks out:
 * the same prediction Inspect shows for that aim, so the two always agree.
 */
export function* reachableWeakPointsSteps(world: World, max = 3, mods: ShotMods = NO_MODS): Generator<void, CaddieSpot[], void> {
  const ranked = yield* world.weakPointsSteps(12);
  const out: Array<CaddieSpot & { weight: number; roofSupport: number }> = [];
  const reach = world.punch > 1 ? 0.46 * world.punch * 0.55 : 0.35;
  for (const wp of ranked) {
    const p = world.parts[wp.part];
    if (!p) continue;
    const aimed = shotAt(world, 'standard', p, 1, mods);
    if (!aimed.reach) continue;
    yield;
    const pr = predict(world, aimed.shot, mods);
    const c = pr.contact;
    const v = pr.velocity;
    if (c && v && Math.hypot(c.px - p.x, c.py - p.y, c.pz - p.z) <= reach) {
      const patch = world.impactPatch(c, v.x, v.y, v.z, BALLS.standard, mods.damage);
      if (patch.length && patch.length * 2 >= world.punchPatch(c.part.id).length) {
        const f = yield* world.forecastSteps(patch);
        out.push({ part: wp.part, count: f.count, roof: f.roof, weight: f.weight, roofSupport: f.roofSupport, patch });
      }
    }
    yield;
  }
  // Same order as the house's own ranking, on what the real shot does: roof first.
  out.sort((a, b) => b.roof - a.roof || b.roofSupport - a.roofSupport || b.weight - a.weight);
  return out.slice(0, max).map(({ part, count, roof, patch }) => ({ part, count, roof, patch }));
}

/** What Inspect shows for the shot being aimed. */
export interface InspectView {
  /** What the ball knocks out where the flight first touches the house. */
  patch: number[];
  /** What the shared forecast says could follow: house parts, and gas bottles that would go off. */
  threatened: number[];
  /** Roof sections among them. */
  roof: number;
}

/**
 * Inspect's reading of an aimed shot: the patch it knocks out and World.forecast
 * on that patch, the same prediction the caddie ranks its spots by. Nothing when
 * the flight's first touch is not the house.
 */
export function inspectShot(world: World, pr: Prediction | null, def: BallDef, damage = 1): InspectView {
  const c = pr?.contact;
  const v = pr?.velocity;
  if (!c || !v || !c.part.house) return { patch: [], threatened: [], roof: 0 };
  const patch = world.impactPatch(c, v.x, v.y, v.z, def, damage);
  if (!patch.length) return { patch, threatened: [], roof: 0 };
  const threatened = world.forecast(patch).parts.filter((id) => { const q = world.parts[id]; return !!q && (q.house || !!q.volatile); });
  return { patch, threatened, roof: threatened.filter((id) => isRoofSection(world.parts[id]!)).length };
}
