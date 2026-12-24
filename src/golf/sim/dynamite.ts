import type { HouseInfo } from './house';
import { FOUNDATION_TOP } from './house';
import { DEG, clamp, lerp, type Rng } from './math';

/**
 * Dynamite Golf: a launcher beside the golfer tosses a stick of dynamite away from the tee, toward
 * the house, and the golfer drives a ball into it. A hit does not blow the stick up where it is: it
 * redirects it and drives it into the house, and where it goes off decides what it is worth. The
 * timing of the swing sets how clean the hit is, the swipe sets the line and the power. This module
 * is the pure part: the throws, the swing, the shot a hit makes and what a blast carries. Nothing
 * here keeps state; the World flies the sticks (sim/world.ts) and the round runs the game
 * (sim/dynamite-round.ts).
 */

// ------------------------------------------------------------------ tuning

/**
 * Every number that decides how Dynamite Golf plays, in one place. Distances are metres, times
 * seconds, angles degrees. The tests and the bots (`pnpm dynamite`) read these, so a change here is
 * a change everywhere.
 */
export const DYNAMITE_TUNING = {
  launcher: {
    /** Where the launcher stands, from the tee: to the golfer's right and a step behind the ball. */
    dx: 1.9,
    dz: -0.5,
    /** The height a stick leaves the arm at. */
    armY: 1.15,
    /** The tell before a launch: the lamp blinks, two beeps, the arm winds down. */
    tell: 0.8,
    /** The crate's tell: longer, everybody should be looking. */
    crateTell: 1.15,
    /** A fake: the tell, a dry clunk and nothing. The real launch comes this long after the clunk. */
    fakePause: 0.6,
  },
  toss: {
    /** The contact zone: this far in front of the tee, measured toward the house. */
    zoneAhead: 7.5,
    /**
     * Going-away tosses, least and most: the apex above the lawn, the height a perfect hit meets it
     * on the way down (low, over the lawn, where stick and shadow close on the ring together), and
     * the seconds from the arm to the ring.
     */
    lob: { apex: [4.6, 5.4] as [number, number], hit: [2.3, 2.8] as [number, number], reach: [1.35, 1.55] as [number, number] },
    line: { apex: [3.2, 3.8] as [number, number], hit: [2.0, 2.5] as [number, number], reach: [0.95, 1.1] as [number, number] },
    /** An angled launch veers off to one side: it is met this far out from the golfer's line. */
    angled: { apex: [3.8, 4.6] as [number, number], hit: [2.1, 2.6] as [number, number], reach: [1.05, 1.25] as [number, number], wide: [1.2, 2.3] as [number, number] },
    /** The old crossing toss, from the traps at the corners of the house, in front of it. */
    crosser: { top: [2.4, 3.4] as [number, number], air: [1.6, 1.85] as [number, number] },
    /** Every toss reaches the contact zone at least this long after it leaves the arm. */
    minReach: 0.72,
    /** Flight speed: the first-ever toss, then down the street (first house, last), plus this much through a round. */
    tempo: { first: 0.8, street: [0.9, 1.12] as [number, number], round: 0.1 },
  },
  swing: {
    /** The ball's flight from the tee to the stick: short, so the swing is the moment. */
    drive: 0.12,
    /** Timing windows either side of the perfect moment: PERFECT, GOOD, SLICED. Outside, a whiff. */
    perfect: 0.04,
    good: 0.095,
    slice: 0.18,
    /** A tap or a click has no swipe to read: this much power. */
    tapPower: 0.65,
    /** Swipe speed, in screen heights per second, for the softest and the hardest swing. */
    swipeSoft: 0.7,
    swipeHard: 2.6,
    /** The least power a swipe gives. */
    minPower: 0.3,
    /** The widest a swipe can send it, either side of straight at the house. */
    maxYaw: 24,
    /** A tap off the perfect window pulls (early) or pushes (late): this much at the edge of GOOD. */
    pull: 9,
    /** A GOOD swipe strays this much off its line at the edge of its window. */
    goodStray: 2.5,
    /** A SLICED hit goes this wide, early pulled and late pushed, from the edge of GOOD to the edge of SLICED. */
    sliceWide: [9, 15] as [number, number],
  },
  /** The sweet spot: what each grade of hit does to the stick. */
  shot: {
    /**
     * loft: degrees above the straight line from contact to the target (less is flatter and faster).
     * depth: how far past the front wall it is driven at full power, as a share of the house's depth
     *   (below zero it comes down that far short of the wall).
     * pen: how much it can punch through on the way (a brick wall costs 1).
     */
    perfect: { loft: 3, depth: 0.6, pen: 2.6 },
    good: { loft: 7, depth: 0.3, pen: 1.35 },
    sliced: { loft: 17, depth: -0.28, pen: 0.3 },
    /** Power scales the depth from this share of the grade's own (softest swing) to all of it. */
    softDepth: 0.35,
    /** The longest fuse a driven stick is ever given (it is cut to reach the shot's target). */
    fuse: 1.8,
  },
  /** What punching through costs a driven stick, by part. Unlisted kinds cost `other`. */
  pen: { glass: 0.05, frame: 0.15, door: 0.3, furniture: 0.25, tile: 0.3, ridge: 0.4, deck: 0.55, partition: 0.55, stair: 0.5, floor: 0.8, column: 0.9, brick: 1, lintel: 1.2, other: 0.7, hole: 0.55, slow: 0.84 },
  blast: {
    /** Blast radius by what set it off. A blast still reaches the house from a near miss. */
    reach: { perfect: 4.2, good: 3.8, sliced: 3.3, lit: 3.4 },
    /** Strength at the middle (a gas bottle's is 1.25). */
    core: { perfect: 0.95, good: 0.75, sliced: 0.55, lit: 0.65 },
    /** Out on the lawn or against the front wall, the house behind it counts this much per metre of depth. */
    outsideCarry: 0.6,
  },
  /** Going off deep inside is worth more: strength x (1 + bonus x depth), depth 0 at the front wall, 1 at the back. */
  depth: { bonus: 0.8 },
  /** A direct hit on a weak point: this close, and what it does. */
  weak: { hit: 1.5, reach: 1.25, core: 1.5, collapse: 1.4 },
  /** Consecutive GOOD or PERFECT hits: the multiplier for the 1st, 2nd, 3rd... hit of a run. */
  combo: { mult: [1, 1.2, 1.4, 1.7, 2] as number[], reach: 0.05 },
  /** The difficulty ramp: d = street x level + round x progress, each kind fades in over its band of d. */
  ramp: {
    street: 0.78,
    round: 0.3,
    line: [0.06, 0.4] as [number, number],
    angled: [0.3, 0.62] as [number, number],
    crosser: [0.55, 0.85] as [number, number],
    fake: { from: 0.45, chance: [0.08, 0.16] as [number, number] },
    dud: { from: 0.4, chance: [0.06, 0.12] as [number, number] },
  },
};

const T = DYNAMITE_TUNING;
const G = 9.81;

// ------------------------------------------------------------------ the lot

export type ThrowKind = 'lob' | 'line' | 'angled' | 'crosser' | 'crate';

export interface Throw {
  kind: ThrowKind;
  /** A crosser's trap (-1 left, 1 right) or the way an angled launch veers; 0 straight. */
  side: -1 | 0 | 1;
  x0: number;
  y0: number;
  z0: number;
  vx: number;
  vy: number;
  vz: number;
  /** Its own gravity: a lob hangs, a line does not. A toss is a prop, not a ball. */
  g: number;
  /** Seconds to the landing. */
  end: number;
  /** Seconds to the middle of the contact zone: the moment a perfect hit meets it. */
  tStar: number;
  /** No fuse: let it go and the throw is free; hit it and it only thuds. */
  dud: boolean;
}

/** The lot as the throws see it. Fixed per house. */
export interface Range {
  tee: { x: number; z: number };
  launcher: { x: number; y: number; z: number };
  /** The frontmost standing piece of the house, porch included (z). */
  frontZ: number;
  /** The outside face of the front wall (z): depth is measured from here. */
  wallZ: number;
  /** Depth of the house, front wall to back wall. */
  depth: number;
  halfW: number;
  /** The contact zone for going-away tosses (z). */
  zoneZ: number;
  /** The plane the crossers fly in, just in front of the house, and the traps at x = ±trapX on it. */
  planeZ: number;
  trapX: number;
  wallTop: number;
  ridgeY: number;
  /** The highest a toss goes, for the camera. */
  ceiling: number;
}

/** The height a stick lies at on the lawn. */
export const REST_Y = 0.16;
/** A crosser's arm height on the traps. */
export const ARM_Y = 1.5;
/** How far past the house's frontmost piece the crossers' plane stands. */
const PLANE_CLEAR = 0.62;
/** The traps stand this far outside the side walls. */
export const TRAP_OUT = 2.5;

export function rangeFor(info: HouseInfo, frontZ: number): Range {
  const L = T.launcher;
  const tee = { x: info.tee.x, z: info.tee.z };
  return {
    tee,
    launcher: { x: tee.x + L.dx, y: L.armY, z: tee.z + L.dz },
    frontZ,
    wallZ: info.interior.maxZ + 0.3,
    depth: info.D,
    halfW: info.W / 2,
    zoneZ: tee.z - T.toss.zoneAhead,
    planeZ: frontZ + PLANE_CLEAR,
    trapX: Math.min(13.2, info.W / 2 + TRAP_OUT),
    wallTop: info.wallTop,
    ridgeY: info.ridgeY,
    ceiling: Math.max(info.ridgeY + 1.2, T.toss.lob.apex[1] + 1.2),
  };
}

const between = (rng: Rng, [a, b]: [number, number]): number => a + (b - a) * rng.next();

/** A ballistic toss from a point to a landing spot, topping out at `apex`, in `air` seconds. */
function ballistic(kind: ThrowKind, side: -1 | 0 | 1, x0: number, y0: number, z0: number, x1: number, z1: number, apex: number, air: number): Throw {
  const up = Math.sqrt(Math.max(0.05, apex - y0));
  const down = Math.sqrt(Math.max(0.05, apex - REST_Y));
  const g = (2 * (up + down) * (up + down)) / (air * air);
  return { kind, side, x0, y0, z0, vx: (x1 - x0) / air, vy: Math.sqrt(2 * g * Math.max(0.05, apex - y0)), vz: (z1 - z0) / air, g, end: air, tStar: 0, dud: false };
}

/** The same path flown faster: tempo 1.2 is the same arc in 1/1.2 of the time. */
function hurry(th: Throw, tempo: number): Throw {
  return { ...th, vx: th.vx * tempo, vy: th.vy * tempo, vz: th.vz * tempo, g: th.g * tempo * tempo, end: th.end / tempo, tStar: th.tStar / tempo };
}

/**
 * A going-away toss: from the launcher beside the golfer out toward the house, over its apex and
 * down through the ring at `hit` metres, `reach` seconds after it left the arm. Unhit, it comes
 * down on the lawn a stride past the ring.
 */
function away(kind: ThrowKind, side: -1 | 0 | 1, range: Range, apex: number, hit: number, reach: number, zoneX: number): Throw {
  const L = range.launcher;
  const up = Math.sqrt(Math.max(0.05, apex - L.y));
  const down = Math.sqrt(Math.max(0.05, apex - hit));
  const g = (2 * (up + down) * (up + down)) / (reach * reach);
  const vy = Math.sqrt(2 * g * (apex - L.y));
  const end = vy / g + Math.sqrt((2 * (apex - REST_Y)) / g);
  return { kind, side, x0: L.x, y0: L.y, z0: L.z, vx: (zoneX - L.x) / reach, vy, vz: (range.zoneZ - L.z) / reach, g, end, tStar: reach, dud: false };
}

/**
 * One throw of a kind, randomised inside its band. Tempo is the difficulty: the same shapes, flown
 * faster, capped so no toss reaches the contact zone sooner than T.toss.minReach.
 */
export function makeThrow(rng: Rng, kind: ThrowKind, side: -1 | 0 | 1, range: Range, tempo: number): Throw {
  const S = T.toss;
  // Straight at the house: met a little right of the golfer's line, nearer the launcher.
  const line = range.tee.x + 0.55 + (rng.next() - 0.5) * 0.9;
  const shape = (k: { apex: [number, number]; hit: [number, number]; reach: [number, number] }): [number, number, number] => [between(rng, k.apex), between(rng, k.hit), between(rng, k.reach)];
  let th: Throw;
  if (kind === 'lob') th = away(kind, 0, range, ...shape(S.lob), line);
  else if (kind === 'line') th = away(kind, 0, range, ...shape(S.line), line);
  else if (kind === 'angled') {
    const s: -1 | 1 = side === 1 ? 1 : -1;
    th = away(kind, s, range, ...shape(S.angled), line + s * between(rng, S.angled.wide));
  } else if (kind === 'crosser') {
    // Trap to trap across the front of the house, at window height; met as it crosses the middle.
    const s: -1 | 1 = side === 1 ? 1 : -1;
    const X = range.trapX;
    th = ballistic(kind, s, s * X, ARM_Y, range.planeZ, -s * X * between(rng, [0.85, 1.05]), range.planeZ, between(rng, [S.crosser.top[0], Math.max(S.crosser.top[1], range.wallTop * 0.55)]), between(rng, S.crosser.air));
    th.tStar = Math.abs(th.x0 / th.vx);
  } else {
    // The crate: the whole box, lobbed slow and high from the launcher for the last swing.
    return away(kind, 0, range, S.lob.apex[1] + 0.6, S.lob.hit[1], 1.75, line);
  }
  return hurry(th, clamp(tempo, 0.4, th.tStar / S.minReach));
}

export interface StickPose {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** The toss is over: it is on the lawn. */
  down: boolean;
}

/** Where a toss is t seconds after it left the arm. Exact, so anything can look ahead. */
export function stickAt(th: Throw, t: number, out: StickPose = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, down: false }): StickPose {
  const tt = clamp(t, 0, th.end);
  out.down = t >= th.end;
  out.x = th.x0 + th.vx * tt;
  out.y = Math.max(REST_Y, th.y0 + th.vy * tt - 0.5 * th.g * tt * tt);
  out.z = th.z0 + th.vz * tt;
  out.vx = th.vx;
  out.vy = th.vy - th.g * tt;
  out.vz = th.vz;
  return out;
}

/** Highest point of the toss and when it gets there. */
export function apexOf(th: Throw): { t: number; x: number; y: number; z: number } {
  const t = th.vy / th.g;
  const p = stickAt(th, t);
  return { t, x: p.x, y: p.y, z: p.z };
}

/**
 * The contact zone of a toss: where a perfect hit meets it, and the ring drawn on the lawn under
 * it. The ring is as wide as the toss covers over the lawn in the ball's flight, so the stick's
 * shadow touches the ring's edge exactly when a swing is perfectly timed.
 */
export function zoneOf(th: Throw): { x: number; y: number; z: number; ring: number } {
  const p = stickAt(th, th.tStar);
  return { x: p.x, y: p.y, z: p.z, ring: clamp(Math.hypot(th.vx, th.vz) * T.swing.drive, 0.45, 1.8) };
}

// ------------------------------------------------------------------ the swing

export type Grade = 'perfect' | 'good' | 'sliced';

/** What the player did: a tap (or click) is timing alone; a swipe adds a line and a power. */
export interface SwingInput {
  /** World yaw of the swipe's line, degrees, positive to the right (+x). Absent for a tap. */
  yaw?: number;
  /** 0..1 from the swipe's speed. Absent for a tap. */
  power?: number;
  /** Where a clean tap goes (world yaw, degrees): the round picks it. Straight at the house without one. */
  line?: number;
}

/** What a hit does to the stick: the line, the speed and how much it can punch through. */
export interface Shot {
  grade: Grade;
  yaw: number;
  pitch: number;
  speed: number;
  vx: number;
  vy: number;
  vz: number;
  pen: number;
  power: number;
  /** Its fuse: seconds of flight to the target, where it goes off if nothing has stopped it first. */
  life: number;
}

export interface SwingPlan {
  hit: boolean;
  /** Seconds off the perfect moment: below zero early, above late. */
  err: number;
  timing: 'early' | 'late' | 'perfect';
  grade: Grade | null;
  /** Stick age when the ball gets there. */
  meet: number;
  /** Where the ball is sent: the stick's middle on a hit, the middle of the zone on a whiff. */
  ball: { x: number; y: number; z: number };
  shot: Shot | null;
}

export function gradeFor(err: number): Grade | null {
  const a = Math.abs(err);
  return a <= T.swing.perfect ? 'perfect' : a <= T.swing.good ? 'good' : a <= T.swing.slice ? 'sliced' : null;
}

/** Yaw (deg) from a point straight at the middle of the front wall. */
export function yawToHouse(x: number, z: number, range: Range): number {
  return Math.atan2(-x, Math.max(0.5, z - range.wallZ)) / DEG;
}

/** Swipe speed (screen heights per second) to power. */
export function swipePower(speed: number): number {
  const S = T.swing;
  return clamp((speed - S.swipeSoft) / (S.swipeHard - S.swipeSoft), S.minPower, 1);
}

/**
 * A swing made now, `age` seconds into the toss. The ball takes T.swing.drive to get there: how far
 * that lands from the perfect moment is the grade. A tap pulls early and pushes late; a swipe sets
 * the line, and a hit off the sweet spot strays from it. A whiff sends the ball through the zone.
 */
export function planSwing(th: Throw, age: number, input: SwingInput, range: Range, aim?: (x: number, z: number, yaw: number) => AimPoint): SwingPlan {
  const S = T.swing;
  const meet = age + S.drive;
  const err = meet - th.tStar;
  const grade = gradeFor(err);
  const timing = Math.abs(err) <= S.perfect ? 'perfect' : err < 0 ? 'early' : 'late';
  const at = stickAt(th, meet);
  if (!grade || at.down) {
    const z = zoneOf(th);
    return { hit: false, err, timing, grade: null, meet, ball: { x: z.x, y: z.y, z: z.z }, shot: null };
  }
  const a = Math.abs(err);
  const sgn = err < 0 ? -1 : 1;
  const straight = yawToHouse(at.x, at.z, range);
  let yaw = clamp(input.yaw ?? input.line ?? straight, straight - S.maxYaw, straight + S.maxYaw);
  if (grade === 'good') yaw += sgn * (input.yaw === undefined ? S.pull : S.goodStray) * ((a - S.perfect) / (S.good - S.perfect));
  else if (grade === 'sliced') yaw += sgn * lerp(S.sliceWide[0], S.sliceWide[1], (a - S.good) / (S.slice - S.good));
  const power = clamp(input.power ?? S.tapPower, 0, 1);
  return { hit: true, err, timing, grade, meet, ball: { x: at.x, y: at.y, z: at.z }, shot: shotFor(grade, at, yaw, power, range, aim?.(at.x, at.z, yaw)) };
}

/** Where a shot is headed: the height it goes in at, and for a weak point it is lined up on, how deep that sits (m past the front wall). */
export interface AimPoint {
  y: number;
  depth?: number;
}

/**
 * The shot a hit makes: on the swing's line, into the house to the grade's depth past the front
 * wall (deeper for a cleaner, harder hit), launched a little above the straight line to it. The
 * flatter the loft, the faster it has to go to get there: a perfect hit is a rocket. Where it goes
 * in comes from the round (`aim`): lined up on a weak point, it flies at the weak point (and can
 * only get as deep as its grade lets it); otherwise in where the house still stands along that
 * line. Without it, low in the ground floor.
 */
export function shotFor(grade: Grade, at: { x: number; y: number; z: number }, yaw: number, power: number, range: Range, aim?: AimPoint): Shot {
  const g = T.shot[grade];
  const p = clamp(power, 0, 1);
  const reach = g.depth > 0 ? g.depth * range.depth * lerp(T.shot.softDepth, 1, p) : g.depth * range.depth;
  const locked = reach > 0 && aim?.depth !== undefined;
  const depth = locked ? (aim?.depth as number) : reach;
  const cy = Math.cos(yaw * DEG);
  const dist = (m: number): number => Math.max(1, (at.z - range.wallZ + m) / Math.max(0.3, cy));
  const d = dist(depth);
  const floor = FOUNDATION_TOP + 0.45;
  const ty = reach > 0 ? (locked ? (aim?.y as number) : clamp(aim?.y ?? floor, floor, Math.max(floor, range.wallTop - 0.6))) : REST_Y;
  const dy = ty - at.y;
  let pitch = Math.atan2(dy, d) / DEG + g.loft;
  // v² = g d² / (2 cos²θ (d tanθ - Δy)); lift it if the target is above that line.
  let room = d * Math.tan(pitch * DEG) - dy;
  while (room < 0.25) {
    pitch += 1;
    room = d * Math.tan(pitch * DEG) - dy;
  }
  const c = Math.cos(pitch * DEG);
  const speed = Math.sqrt((G * d * d) / (2 * c * c * room));
  const vh = speed * c;
  // The fuse: it goes off where it was headed, or as deep as the grade reaches if that is short of
  // it. Aimed at a weak point it gets a breath more, so it meets the weak point rather than stopping a hand short.
  const go = locked ? Math.min(dist(depth) + 0.6, dist(Math.max(reach, 0.3))) : d;
  return { grade, yaw, pitch, speed, vx: vh * Math.sin(yaw * DEG), vy: speed * Math.sin(pitch * DEG), vz: -vh * cy, pen: g.pen * (0.6 + 0.4 * p), power: p, life: Math.min(T.shot.fuse, go / vh + 0.02) };
}

/** A missed drive hits the house about like a Classic standard ball at a good pull: this speed (m/s). */
export const MISS_SPEED = 25;

/** How far from the middle of the bundle the ball can pass and still touch it (m), ball included. */
export const STICK_REACH = 0.7;
export const CRATE_REACH = 1.05;
/** A driven stick's size against what it hits. */
export const DRIVEN_R = 0.22;

// -------------------------------------------------------------------- blasts

/** A stick lit by another blast goes off after this long (plus a breath of jitter), so chains ripple. */
export const CHAIN_FUSE = 0.11;

export interface Charge {
  /** Blast radius, m. */
  reach: number;
  /** Strength at the middle (the gas bottle's is 1.25). */
  core: number;
}

/** A good hit's blast radius, for anything that wants a typical reach. */
export const STICK_REACH_M = T.blast.reach.good;
export const CRATE_CHARGE: Charge = { reach: 9.5, core: 3.2 };

/** The combo multiplier for the nth GOOD-or-better hit in a row (n from 1). */
export function comboMult(n: number): number {
  const m = T.combo.mult;
  return n <= 0 ? 1 : (m[Math.min(n, m.length) - 1] as number);
}

/** What a blast carries before depth and weak points: the grade, the power and the combo. */
export function chargeFor(grade: Grade | 'lit', power: number, mult: number): Charge {
  const p = clamp(power, 0, 1);
  const reach = T.blast.reach[grade] * (0.9 + 0.1 * p) * (1 + T.combo.reach * Math.max(0, mult - 1) * 2);
  return { reach, core: T.blast.core[grade] * (0.8 + 0.2 * p) * mult };
}

/** Depth of a point past the front wall, 0 at the wall face, 1 at the back wall. */
export function depthOf(z: number, range: Pick<Range, 'wallZ' | 'depth'>): number {
  return clamp((range.wallZ - z) / range.depth, 0, 1);
}

/** The strength multiplier for going off at this depth. */
export function depthMult(depth: number): number {
  return 1 + T.depth.bonus * clamp(depth, 0, 1);
}

// ------------------------------------------------------------------ the round

/** How often a house throws each kind, as weights. */
export type ThrowMix = Partial<Record<Exclude<ThrowKind, 'crate'>, number>>;

/** Seconds after a shot resolves before the next tell. */
export const GAP = 1;

/** How hard the round is right now: `level` is how far down the street (0..1), `prog` how far into the round. */
export function difficulty(level: number, prog: number): number {
  return clamp(T.ramp.street * clamp(level, 0, 1) + T.ramp.round * clamp(prog, 0, 1), 0, 1.2);
}

const fadeIn = (d: number, [a, b]: [number, number]): number => clamp((d - a) / (b - a), 0, 1);

/**
 * Which kind to throw next. Early on, slow high going-away lobs straight at the house; then lines
 * (faster, lower), then angled launches, and last the crossing toss from the traps at the corners.
 * A house can have a mix of its own instead, so each one throws in its own way.
 */
export function pickKind(rng: Rng, d: number, mix?: ThrowMix): ThrowKind {
  const R = T.ramp;
  const w: Array<[ThrowKind, number]> = mix ? (Object.entries(mix) as Array<[ThrowKind, number]>) : [
    ['lob', Math.max(0.12, 1 - 0.85 * d)],
    ['line', 0.8 * fadeIn(d, R.line)],
    ['angled', 0.7 * fadeIn(d, R.angled)],
    ['crosser', 0.55 * fadeIn(d, R.crosser)],
  ];
  let r = rng.next() * w.reduce((s, [, x]) => s + x, 0);
  for (const [k, x] of w) {
    r -= x;
    if (r <= 0) return k;
  }
  return 'lob';
}

/** The occasional fake (the tell, a clunk, nothing) and dud (no fuse), late in the ramp only. */
export function trickFor(rng: Rng, d: number): { fake: boolean; dud: boolean } {
  const R = T.ramp;
  const f = d >= R.fake.from ? lerp(R.fake.chance[0], R.fake.chance[1], fadeIn(d, [R.fake.from, 1])) : 0;
  const u = d >= R.dud.from ? lerp(R.dud.chance[0], R.dud.chance[1], fadeIn(d, [R.dud.from, 1])) : 0;
  const a = rng.next();
  const b = rng.next();
  return { fake: a < f, dud: b < u };
}

/** How fast the tosses fly: it ramps down the street and inside a round. */
export function tempoFor(level: number, prog: number): number {
  return lerp(T.toss.tempo.street[0], T.toss.tempo.street[1], clamp(level, 0, 1)) + T.toss.tempo.round * clamp(prog, 0, 1);
}
