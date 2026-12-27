import { crossing, predict, solveAim, type Prediction } from '../sim/aim';
import { BALLS, type BallDef, type BallId } from '../sim/balls';
import { DEG } from '../sim/math';
import { STRIKE } from '../sim/strike';
import { NO_MODS, drain, isRoofSection, type Shot, type ShotMods, type WeakPoint, type World } from '../sim/world';
import { powerFor } from './controls';

export interface AimedShot {
  shot: Shot;
  /** The ball reaches the target at this power. When false it falls short, flying its furthest. */
  reach: boolean;
}

/**
 * The shot that sends the ball through a target point at the power a pull
 * gives, in still air: the flattest flight that gets there. Too soft to get
 * there, it flies at its furthest angle so the guide shows it dropping short.
 * The wind is not allowed for (aim.ts): the player does that by aiming off.
 * `strike` is how it was struck (sim/strike.ts); left out, a plain hit.
 */
export function shotAt(world: World, ball: BallId, target: { x: number; y: number; z: number }, pull: number, mods: ShotMods = NO_MODS, strike?: number): AimedShot {
  const power = powerFor(pull);
  const s = solveAim(world, ball, target, power, mods);
  const struck = (shot: Shot): Shot => (strike === undefined ? shot : { ...shot, strike });
  if (s && s.pitch <= 60) return { shot: struck(s), reach: true };
  const tee = world.info.tee;
  const yaw = Math.atan2(target.x - tee.x, tee.z - target.z) / DEG;
  return { shot: struck({ ball, yaw, pitch: 38, power }), reach: false };
}

/**
 * Where to touch so a pure strike at this pull lands on a spot in this wind:
 * the spot, moved upwind (and up or down) by however far the wind carries the
 * ball off it. What a good player does by eye; the bots and the caddie's
 * search use it. In still air it is the spot itself.
 */
export function aimOff<T extends { x: number; y: number; z: number }>(world: World, ball: BallId, spot: T, pull: number, mods: ShotMods = NO_MODS): T {
  if (!world.wind.x && !world.wind.z) return spot;
  let at = { ...spot };
  for (let i = 0; i < 6; i++) {
    const s = shotAt(world, ball, at, pull, mods, 0);
    if (!s.reach) return spot;
    const c = crossing(world, s.shot, spot.z, mods);
    if (!c) return spot;
    const ex = c.x - spot.x;
    const ey = c.y - spot.y;
    at = { ...at, x: at.x - ex, y: Math.max(0.12, at.y - ey) };
    if (Math.hypot(ex, ey) < 0.01) break;
  }
  return at;
}

/** The shot a good player means at a spot: aimed off for the wind (aimOff) and struck pure. */
export function pureShotAt(world: World, ball: BallId, spot: { x: number; y: number; z: number }, pull: number, mods: ShotMods = NO_MODS): AimedShot {
  return shotAt(world, ball, aimOff(world, ball, spot, pull, mods), pull, mods, 0);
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

/** How far past the front of the house a touch beside or above it may still find a side wall or the roof (m). */
const AIR_DEPTH = 1.5;

/**
 * What the player means by a touch: the first solid thing along the view ray,
 * or the lawn. A ray that goes in through an opening (a window, the door, a
 * hole a ball has made) means the opening itself: the shot is meant to go
 * through it, so it aims there, not at whatever the ray finds deep inside the
 * house (a floor, the far wall, the ground under the house), which the flight
 * from the tee would only reach by going through the wall below.
 *
 * A touch in the air beside or above the house means that point in the air,
 * level with the front wall: aiming off for the wind, the player aims past a
 * corner or over the eaves and lets the wind bring the ball back. It still
 * means a side wall or the roof if the ray finds one soon after.
 */
export function pickTarget(world: World, r: Ray): { x: number; y: number; z: number } | null {
  const box = world.info.interior;
  const front = box.maxZ + OPENING_BACK * 2;
  const depth = box.maxZ - box.minZ + AIR_DEPTH;
  let opening: { x: number; y: number; z: number } | null = null;
  let air: { x: number; y: number; z: number; t: number } | null = null;
  for (let t = 1; t < 90; t += 0.08) {
    const x = r.ox + r.dx * t;
    const y = r.oy + r.dy * t;
    const z = r.oz + r.dz * t;
    if (y <= 0.05) return opening ?? (air ? { x: air.x, y: air.y, z: air.z } : { x, y: 0.12, z });
    const c = world.contactAt(x, y, z, 0.03);
    if (c) return opening ?? { x: c.px + c.nx * 0.02, y: c.py + c.ny * 0.02, z: c.pz + c.nz * 0.02 };
    if (!opening && x > box.minX && x < box.maxX && y > box.minY && y < box.maxY && z > box.minZ && z < box.maxZ) {
      const back = t - OPENING_BACK;
      opening = { x: r.ox + r.dx * back, y: r.oy + r.dy * back, z: r.oz + r.dz * back };
    }
    if (!air && !opening && r.dz < 0 && z <= front) {
      const k = (front - (r.oz + r.dz * (t - 0.08))) / (r.dz * 0.08);
      const ax = x - r.dx * 0.08 * (1 - k);
      const ay = y - r.dy * 0.08 * (1 - k);
      const beside = ax < box.minX - 0.3 || ax > box.maxX + 0.3 || ay > world.info.wallTop;
      if (beside && Math.abs(ax) < world.info.W / 2 + 6 && ay < world.info.ridgeY + 5) air = { x: ax, y: ay, z: front, t };
    }
    if (air && !opening && (t - air.t) * Math.abs(r.dz) > depth) return { x: air.x, y: air.y, z: air.z };
  }
  return opening ?? (air ? { x: air.x, y: air.y, z: air.z } : null);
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
  /** The part the ball actually meets there (it can outlast the blow, as a lintel does). */
  struck: number;
  /** Roof sections that only come down if a gas bottle goes (Projection.roofChained). */
  roofChained: number;
  /** Gas bottles that go: knocked out, or set off on the way. */
  gas: number;
  /** Parts the roof rests on that go (Projection.roofSupport). */
  roofSupport: number;
  /** Roof sections that still come down without a bottle set off by falling masonry (World.forecastWithoutMasonrySteps): the tie-break between spots rated the same. */
  roofSure: number;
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
  const out: Array<CaddieSpot & { weight: number }> = [];
  const reach = world.punch > 1 ? 0.46 * world.punch * 0.55 : 0.35;
  for (const wp of ranked) {
    const p = world.parts[wp.part];
    if (!p) continue;
    // Aimed off for the wind, as a good player would, and struck pure.
    const aimed = pureShotAt(world, 'standard', p, 1, mods);
    if (!aimed.reach) continue;
    yield;
    const pr = predict(world, aimed.shot, mods);
    const c = pr.contact;
    const v = pr.velocity;
    if (c && v && Math.hypot(c.px - p.x, c.py - p.y, c.pz - p.z) <= reach) {
      const patch = world.impactPatch(c, v.x, v.y, v.z, BALLS.standard, mods.damage * STRIKE.punch);
      if (patch.length && patch.length * 2 >= world.punchPatch(c.part.id).length) {
        const f = yield* world.forecastSteps(patch);
        const gas = [...patch, ...f.parts].filter((id) => !!world.parts[id]?.volatile).length;
        // Without a bottle going, falling masonry has nothing to set off: the same roof.
        const roofSure = gas && f.roof ? (yield* world.forecastWithoutMasonrySteps(patch)).roof : f.roof;
        out.push({ part: wp.part, count: f.count, roof: f.roof, weight: f.weight, roofSupport: f.roofSupport, patch, struck: c.part.id, roofChained: f.roofChained, gas, roofSure });
      }
    }
    yield;
  }
  // Same order as the house's own ranking, on what the real shot does: roof first. Between spots
  // with the same roof, the one that needs no bottle set off by falling masonry (the guess in the
  // chain that is right about half the time) comes first.
  // On a golf hole the whole house has to come down: weight alone.
  if (world.panels.length) out.sort((a, b) => b.weight - a.weight);
  else out.sort((a, b) => b.roof - a.roof || b.roofSure - a.roofSure || b.roofSupport - a.roofSupport || b.weight - a.weight);
  return out.slice(0, max).map(({ weight: _, ...spot }) => spot);
}

/** What the ball meets first: nothing, the house, a gas bottle, or something else (a bench, a mailbox, furniture). */
export type FirstHit = 'none' | 'house' | 'gas' | 'object';

/** Where an aimed shot first lands and what it knocks out there: cheap enough to work out on every aim change. */
export interface ImpactView {
  hit: FirstHit;
  /** The part the ball meets first (-1 for none). */
  struck: number;
  /** Where it meets it. */
  at: { x: number; y: number; z: number } | null;
  /** What it is, in words, when it is not a plain part of the house ('roof tiles', 'garden bench'). */
  label: string;
  /** What the ball knocks out there (World.impactPatch): the rule the game applies to whatever it hits. */
  patch: number[];
}

/** What Inspect shows for the shot being aimed. */
export interface InspectView extends ImpactView {
  /** What goes from the structure alone (support lost, overload): expected to fall. House parts and gas bottles. */
  sure: number[];
  /** What only goes once a gas bottle does: could follow. */
  chained: number[];
  /** sure and chained together. */
  threatened: number[];
  /** Roof sections among threatened, and how many of them only with the gas. */
  roof: number;
  roofChained: number;
  /** Of roofChained, those that only come down if masonry falling on a bottle sets it off (the one guess in the chain, World.forecastWithoutMasonrySteps). */
  roofMasonry: number;
}

/** Plain words for a part: lower case unless it is an initialism (TV stays TV). */
const named = (label: string | undefined, fallback: string): string => {
  const l = label ?? fallback;
  return /^[A-Z]{2}/.test(l) ? l : l.charAt(0).toLowerCase() + l.slice(1);
};

/**
 * Where the flight first touches something, and what the ball knocks out
 * there. Whatever it hits, the patch is the one the game applies (a ball with
 * punch takes the pieces around anything it hits), so a shot that meets a gas
 * bottle or a bench first is read too, not waved off.
 */
export function impactView(world: World, pr: Prediction | null, def: BallDef, damage = 1): ImpactView {
  const c = pr?.contact;
  const v = pr?.velocity;
  if (!c || !v) return { hit: 'none', struck: -1, at: null, label: '', patch: [] };
  const p = c.part;
  const hit: FirstHit = p.volatile ? 'gas' : p.house ? 'house' : 'object';
  const label = p.kind === 'tile' ? 'roof tiles' : hit === 'house' ? '' : named(p.label, p.kind);
  return { hit, struck: p.id, at: { x: c.px, y: c.py, z: c.pz }, label, patch: world.impactPatch(c, v.x, v.y, v.z, def, damage) };
}

/** Inspect's reading of an impact, in steps (World.forecastSteps), so the play screen can spread it over frames. */
export function* inspectSteps(world: World, impact: ImpactView): Generator<void, InspectView, void> {
  const none = { ...impact, sure: [], chained: [], threatened: [], roof: 0, roofChained: 0, roofMasonry: 0 };
  if (!impact.patch.length) return none;
  const f = yield* world.forecastSteps(impact.patch);
  const counts = (id: number): boolean => {
    const q = world.parts[id];
    return !!q && (q.house || !!q.volatile);
  };
  const chainedSet = new Set(f.chained);
  const threatened = f.parts.filter(counts);
  const sureRoof = f.roofChained ? (yield* world.forecastWithoutMasonrySteps(impact.patch)).roof : f.roof;
  return {
    ...impact,
    sure: threatened.filter((id) => !chainedSet.has(id)),
    chained: threatened.filter((id) => chainedSet.has(id)),
    threatened,
    roof: threatened.filter((id) => isRoofSection(world.parts[id]!)).length,
    roofChained: f.roofChained,
    roofMasonry: Math.min(f.roofChained, Math.max(0, f.roof - sureRoof)),
  };
}

/**
 * Inspect's reading of an aimed shot: what the ball meets first, the patch it
 * knocks out there and World.forecast on that patch, the same prediction the
 * caddie ranks its spots by, split into what is expected to fall and what
 * could follow if a gas bottle goes.
 */
export function inspectShot(world: World, pr: Prediction | null, def: BallDef, damage = 1): InspectView {
  return drain(inspectSteps(world, impactView(world, pr, def, damage)));
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/**
 * Inspect's line for a reading: what the ball hits when it is not the house,
 * what is expected to come down, and, kept apart, what could follow if the
 * gas goes. Never asks for an aim at the house when the shot is on it.
 */
export function inspectNote(world: World, v: InspectView, reach = true): string {
  if (v.hit === 'none') return reach ? 'The ball does not hit anything on this line.' : 'The ball drops short of the house. Pull harder.';
  const P = world.parts;
  const first = v.hit === 'gas' ? 'The ball hits a gas bottle first. ' : v.hit === 'object' || v.label ? `The ball hits the ${v.label} first. ` : '';
  const out = v.patch.filter((id) => P[id]!.house).length;
  if (!v.patch.length) return v.hit === 'house' && !v.label ? 'That hit only glances off. Pull harder or find a straighter line.' : `${first}It glances off.`;
  if (v.hit === 'object' && !out && !v.threatened.length && !v.patch.some((id) => P[id]!.volatile)) return `${first}Inspect cannot see past it.`;
  const sure = v.sure.filter((id) => !P[id]!.volatile).length;
  const roofSure = v.roof - v.roofChained;
  const chained = v.chained.filter((id) => !P[id]!.volatile).length;
  const bottles = [...v.patch, ...v.threatened].filter((id) => !!P[id]!.volatile).length;
  const base = sure
    ? `This brings down ${plural(sure, 'piece')}${roofSure ? `, including ${roofSure === 1 ? 'a roof section' : `${roofSure} roof sections`}` : ''}.`
    : out
      ? `This knocks out ${plural(out, 'piece')}. ${bottles ? 'The wall itself holds.' : 'Nothing looks likely to follow. The wall around it carries the load.'}`
      : '';
  const gasGoes = v.roofMasonry === v.roofChained ? 'If falling bricks set off the gas' : 'If the gas goes';
  const gas = !bottles ? ''
    : v.roofChained ? `${gasGoes}, ${plural(v.roofChained, roofSure ? 'more roof section' : 'roof section', roofSure ? 'more roof sections' : 'roof sections')} could follow.`
    : chained ? `If the gas goes, ${plural(chained, 'more piece', 'more pieces')} could follow.`
    : bottles === 1 ? 'A gas bottle could go off.' : `${bottles} gas bottles could go off.`;
  return `${first}${[base, gas].filter(Boolean).join(' ')}`.trim();
}
