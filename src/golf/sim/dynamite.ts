import type { HouseInfo } from './house';
import { TANK_BLAST } from './house';
import { clamp, lerp, type Rng } from './math';

/**
 * Dynamite Golf: sticks of dynamite thrown across the front of the house like clay pigeons, and a
 * driver ball to break them in the air. This module is the pure part: where the throws go, how a
 * stick flies, how the ball is launched and what a hit is worth. Nothing here keeps state; the
 * World carries the sticks (sim/world.ts) and the round runs the game (sim/dynamite-round.ts).
 *
 * Every stick flies in one vertical plane just in front of the frontmost part of the house, so
 * what the player sees from the tee is true: a stick that looks beside the porch column is beside
 * the porch column.
 */

export type ThrowKind = 'lob' | 'crosser' | 'riser' | 'skipper' | 'crate';

export interface Throw {
  kind: ThrowKind;
  /** Which trap threw it: -1 the left one, 1 the right. It flies toward the other side. */
  side: -1 | 1;
  x0: number;
  y0: number;
  vx: number;
  vy: number;
  /** Its own gravity (m/s²): a lob hangs, a crosser does not. A stick is a prop, not a ball. */
  g: number;
  /** Seconds to the first landing. */
  t1: number;
  /** Seconds to the end of the flight: the first landing, or the second for a skipper. */
  end: number;
  /** A skipper's second leg (zero otherwise): the speeds it leaves the lawn with. */
  vx2: number;
  vy2: number;
}

/** The lot as the throws see it. Fixed per house. */
export interface Range {
  /** The plane every stick flies in (z, m). */
  planeZ: number;
  /** The traps stand at x = ±trapX on that plane. */
  trapX: number;
  wallTop: number;
  ridgeY: number;
  /** How far above the ridge a lob tops out, least and most (m). */
  lob: [number, number];
  /** The highest a stick goes, for the camera. */
  ceiling: number;
}

/** Height a stick leaves the spring arm at, and the height its middle rests at on the lawn. */
export const ARM_Y = 1.5;
export const REST_Y = 0.16;

/** How far past the house's frontmost piece (porch included) the plane stands. */
const PLANE_CLEAR = 0.62;

/**
 * `tall` is a tall screen (a phone held upright): there is sky to spare above the roof, so the lobs
 * and risers use it. The round is still the same round for the same seed and the same setting.
 */
export function rangeFor(info: HouseInfo, frontZ: number, tall = false, short = false): Range {
  const over = tall ? LOB_OVER_TALL : short ? LOB_OVER_SHORT : LOB_OVER;
  return {
    planeZ: frontZ + PLANE_CLEAR,
    trapX: Math.min(13.2, info.W / 2 + TRAP_OUT),
    wallTop: info.wallTop,
    ridgeY: info.ridgeY,
    lob: over,
    ceiling: info.ridgeY + over[1] + 0.7,
  };
}

/** The traps stand this far outside the side walls (m). */
export const TRAP_OUT = 2.5;

/** A lob tops out this far above the ridge (m): out in the open sky, where it hangs. */
const LOB_OVER: [number, number] = [3, 6];
const LOB_OVER_TALL: [number, number] = [5.5, 10.5];
/** A phone on its side has little sky: the lobs stay closer to the roof, so everything can be drawn bigger. */
const LOB_OVER_SHORT: [number, number] = [1.6, 3.4];

/** No throw is ever shorter than this in the air (s), so there is always time to hit it. */
export const MIN_AIR = 1.05;

const between = (rng: Rng, a: number, b: number): number => a + (b - a) * rng.next();

/** A throw from its three readable numbers: how high it tops out, how far it goes and how long that takes. */
function arc(kind: ThrowKind, side: -1 | 1, trapX: number, top: number, reach: number, air: number): Throw {
  const up = Math.sqrt(top - ARM_Y);
  const down = Math.sqrt(top - REST_Y);
  const g = (2 * (up + down) * (up + down)) / (air * air);
  return { kind, side, x0: side * trapX, y0: ARM_Y, vx: (-side * reach) / air, vy: Math.sqrt(2 * g * (top - ARM_Y)), g, t1: air, end: air, vx2: 0, vy2: 0 };
}

/** The same path flown faster: tempo 1.2 is the same arc in 1/1.2 of the time. */
function hurry(th: Throw, tempo: number): Throw {
  return { ...th, vx: th.vx * tempo, vy: th.vy * tempo, g: th.g * tempo * tempo, t1: th.t1 / tempo, end: th.end / tempo, vx2: th.vx2 * tempo, vy2: th.vy2 * tempo };
}

/** How much of its speed a skipper keeps off the lawn: up, and along. */
const SKIP_UP = 0.8;
const SKIP_ALONG = 0.86;

/**
 * One throw of a kind, randomised inside its band. Tempo is the difficulty: the same shapes, flown
 * faster. It is capped so that no throw spends less than MIN_AIR in the air.
 */
export function makeThrow(rng: Rng, kind: ThrowKind, side: -1 | 1, range: Range, tempo: number): Throw {
  const X = range.trapX;
  let th: Throw;
  if (kind === 'lob') {
    // High and slow, and it hangs at the top.
    th = arc(kind, side, X, range.ridgeY + between(rng, range.lob[0], range.lob[1]), X * between(rng, 1.25, 1.85), between(rng, 2.7, 3.2));
  } else if (kind === 'crosser') {
    // Flat and fast, trap to trap, at window height.
    th = arc(kind, side, X, between(rng, 2.3, Math.max(3.2, range.wallTop * 0.7 + 0.8)), X * between(rng, 1.75, 2.05), between(rng, 1.35, 1.6));
  } else if (kind === 'riser') {
    // Steep: up past the eaves and straight back down near the middle.
    th = arc(kind, side, X, range.ridgeY + between(rng, 0.8, range.lob[0] + 0.6), X * between(rng, 0.8, 1.15), between(rng, 2.0, 2.4));
  } else if (kind === 'skipper') {
    // Low, and it skips once off the lawn in front of the foundation.
    th = arc(kind, side, X, between(rng, 1.9, 2.6), X * between(rng, 0.7, 0.95), between(rng, 0.78, 0.92));
    const land = Math.sqrt(th.vy * th.vy + 2 * th.g * (ARM_Y - REST_Y));
    th.vy2 = land * SKIP_UP;
    th.vx2 = th.vx * SKIP_ALONG;
    th.end = th.t1 + (2 * th.vy2) / th.g;
  } else {
    // The crate: the whole box, lobbed slow and high for the last swing.
    th = arc(kind, side, X, range.ridgeY + (range.lob[0] + range.lob[1]) / 2, X * 1.35, 3.6);
    return th;
  }
  return hurry(th, clamp(tempo, 0.4, th.end / MIN_AIR));
}

export interface StickPose {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** It has skipped (second leg). */
  skipped: boolean;
  /** The flight is over: it is on the lawn. */
  down: boolean;
}

/** Where a thrown stick is t seconds after it left the arm. Exact, so anything can look ahead. */
export function stickAt(th: Throw, t: number, out: StickPose = { x: 0, y: 0, vx: 0, vy: 0, skipped: false, down: false }): StickPose {
  const tt = clamp(t, 0, th.end);
  out.down = t >= th.end;
  if (tt <= th.t1 || th.vy2 === 0) {
    out.skipped = false;
    out.x = th.x0 + th.vx * tt;
    out.y = Math.max(REST_Y, th.y0 + th.vy * tt - 0.5 * th.g * tt * tt);
    out.vx = th.vx;
    out.vy = th.vy - th.g * tt;
  } else {
    const u = tt - th.t1;
    out.skipped = true;
    out.x = th.x0 + th.vx * th.t1 + th.vx2 * u;
    out.y = Math.max(REST_Y, REST_Y + th.vy2 * u - 0.5 * th.g * u * u);
    out.vx = th.vx2;
    out.vy = th.vy2 - th.g * u;
  }
  return out;
}

/** Highest point of the flight and when it gets there. */
export function apexOf(th: Throw): { t: number; x: number; y: number } {
  const t = th.vy / th.g;
  const p = stickAt(th, t);
  return { t, x: p.x, y: p.y };
}

// ------------------------------------------------------------------ the swing

/**
 * Power is ball speed. The ball reaches the stick plane in this long whatever the house and
 * wherever the aim: 0.28 s at a full pull, twice that at the lightest armed one. A constant flight
 * time is what makes the lead learnable: the same pull always asks for the same lead.
 */
export const DRIVE_FAST = 0.28;
export const DRIVE_SLOW = 0.56;

export function driveTime(power: number): number {
  return lerp(DRIVE_SLOW, DRIVE_FAST, clamp(power, 0, 1));
}

/** Where to plant the aim, right now, to meet a stick that is `age` seconds into its flight. */
export function intercept(th: Throw, age: number, power: number): { x: number; y: number; ok: boolean } {
  const p = stickAt(th, age + driveTime(power));
  return { x: p.x, y: p.y, ok: !p.down };
}

/** A missed drive hits the house about like a Classic standard ball at a good pull: this speed (m/s). */
export const MISS_SPEED = 25;

// -------------------------------------------------------------------- the hit

export type Grade = 'clipped' | 'solid' | 'dead';

/** How far from the middle of the bundle the ball can pass and still touch it (m), ball included. */
export const STICK_REACH = 0.7;
export const CRATE_REACH = 1.05;
/** Closer than these is SOLID, and DEAD CENTER. */
export const SOLID_WITHIN = 0.47;
export const DEAD_WITHIN = 0.2;

export function gradeFor(dist: number): Grade {
  return dist <= DEAD_WITHIN ? 'dead' : dist <= SOLID_WITHIN ? 'solid' : 'clipped';
}

/** A clipped stick is knocked along the ball's line at this speed and goes off this much later. */
export const CLIP_FUSE = 0.35;
export const CLIP_SPEED = 3.2;

/** A stick lit by another blast goes off after this long (plus a breath of jitter), so chains ripple. */
export const CHAIN_FUSE = 0.11;

export interface Charge {
  /** Blast radius, m. */
  reach: number;
  /** Strength at the middle (the gas bottle's is 1.25). */
  core: number;
}

/** A solid hit reaches twice as far as a gas bottle. */
export const STICK_REACH_M = TANK_BLAST * 2;
export const STICK_CORE = 0.9;
export const CRATE_CHARGE: Charge = { reach: 9.5, core: 3.2 };

/** Each step of the streak adds this much reach, up to STREAK_CAP steps. */
export const STREAK_REACH = 0.04;
export const STREAK_CAP = 6;

export function streakReach(streak: number): number {
  return 1 + STREAK_REACH * clamp(streak, 0, STREAK_CAP);
}

/**
 * What a hit sets off. The grade is most of it; a harder hit is a bigger blast; the streak adds a
 * little reach. `lit` is a stick set off by another blast, never touched by the ball.
 */
export function chargeFor(grade: Grade | 'lit', power: number, boost: number): Charge {
  const p = clamp(power, 0, 1);
  const g = grade === 'dead' ? { r: 1.16, c: 1.4 } : grade === 'solid' ? { r: 1, c: 1 } : grade === 'clipped' ? { r: 0.74, c: 0.6 } : { r: 0.9, c: 0.8 };
  return { reach: STICK_REACH_M * g.r * (0.92 + 0.08 * p) * boost, core: STICK_CORE * g.c * (0.72 + 0.28 * p) };
}

// ------------------------------------------------------------------ the round

/** Seconds between the caddie's FORE and the stick leaving the arm. */
export const TELEGRAPH = 0.6;
/** Seconds after a shot resolves before the next telegraph. */
export const GAP = 1;
/** From this streak the next throw is a double. */
export const DOUBLE_FROM = 3;

/** Which kind to throw next. `level` is how far down the street (0..1), `prog` how far into the round. */
export function pickKind(rng: Rng, level: number, prog: number): ThrowKind {
  const d = clamp(0.7 * level + 0.3 * prog, 0, 1);
  const w: Array<[ThrowKind, number]> = [
    ['lob', 1 - 0.62 * d],
    ['riser', 0.14 + 0.4 * d],
    ['crosser', 0.04 + 0.5 * d],
    ['skipper', Math.max(0, d - 0.16) * 0.62],
  ];
  let r = rng.next() * w.reduce((s, [, x]) => s + x, 0);
  for (const [k, x] of w) {
    r -= x;
    if (r <= 0) return k;
  }
  return 'lob';
}

/** How fast the throws fly: it ramps down the street and inside a round. */
export function tempoFor(level: number, prog: number): number {
  return lerp(0.84, 1.04, clamp(level, 0, 1)) + 0.12 * clamp(prog, 0, 1);
}

/**
 * A double: one stick from each side, timed to cross in the middle. Both top out there, in front of
 * the house at window height, one a touch above the other: one swing at the crossing takes both,
 * and takes them where it counts.
 */
export function makeDouble(rng: Rng, range: Range, tempo: number): [Throw, Throw] {
  const side: -1 | 1 = rng.next() < 0.5 ? -1 : 1;
  const X = range.trapX;
  const top = between(rng, 2.6, Math.max(3.4, range.wallTop * 0.8));
  const air = between(rng, 2.1, 2.5);
  const a = arc('crosser', side, X, top, X * 2, air);
  const b = arc('crosser', -side as -1 | 1, X, top + 0.5, X * 2, air);
  const k = clamp(tempo * 0.94, 0.4, a.end / MIN_AIR);
  return [hurry(a, k), hurry(b, k)];
}

/** When two mirrored throws cross (x = 0), seconds after they leave the arms. */
export function crossingTime(th: Throw): number {
  return Math.abs(th.x0 / th.vx);
}
