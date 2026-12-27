import { BALLS, type BallDef, type BallId } from './balls';
import { CHAIN_FUSE, CRATE_CHARGE, CRATE_REACH, DRIVEN_R, DYNAMITE_TUNING, MISS_SPEED, STICK_REACH, chargeFor, depthMult, depthOf, stickAt, type Charge, type Grade, type Shot as StickShot, type StickPose, type Throw } from './dynamite';
import { FAULT_HP, FOUNDATION_TOP, STOREY_H, buildLevel, type HouseInfo, type HouseSpec, type YardSpec } from './house';
import { MATERIALS } from './materials';
import { DEG, Rng, clamp } from './math';
import { buildPanels, unbraced, type Panel, type PanelSide } from './panels';
import { PartState, partBox, type Box, type Part } from './parts';
import { SHOT_TUNING, cutCost, flightTo, isNew, punchCost, reachOf, type ClubId, type Swing } from './shot';
import { strikeEffect } from './strike';

/**
 * The golf demolition simulation. Deterministic and fixed-step: the same
 * level and the same shots always give the same result, so levels can be
 * proven solvable in tests and the renderer only ever reads from it.
 *
 * - Balls are spheres, sub-stepped so they never tunnel through a brick.
 * - Parts are static until they break (removed) or lose support (become
 *   falling debris). Support is a graph: every part rests on others, bonds
 *   sideways to its neighbours, and passes its load down.
 * - Falling debris is a box with gravity and spin that lands on the ground,
 *   on rubble or on standing parts, and can break what it lands on.
 */

export const DT = 1 / 120;
export const GRAVITY = 9.81;
/** How close to a mortar joint (m) the contact point must be for a seam shot. */
export const SEAM_TOL = 0.04;
/** Maximum angle between the ball's path and the wall normal for a seam shot. */
export const SEAM_MAX_ANGLE = 38;
/** Share of the hit each brick takes on a seam shot. */
export const SEAM_SHARE = 0.78;
/** Damage per unit of ½mv² (ball units, m/s). */
export const DAMAGE_K = 1 / 100;
const MAX_DEBRIS = 520;
/** Falling pieces hit what they land on this hard (share of the ball damage formula). */
const DEBRIS_DAMAGE = 1.2;

export type RetireReason = 'rest' | 'out' | 'time' | 'blast';

export type SimEvent =
  | { t: 'launch'; ball: number; x: number; y: number; z: number; golfer: number }
  | { t: 'hit'; ball: number; part: number; x: number; y: number; z: number; speed: number; broke: boolean; seam: number }
  | { t: 'ground'; ball: number; x: number; y: number; z: number; speed: number; paved: boolean }
  /** A crack line has started to run (golf holes). */
  | { t: 'fault'; fault: number; x: number; y: number; z: number }
  /** A wall with too little left holding it has started to lean, and then gone over (golf holes). */
  | { t: 'lean'; side: PanelSide; x: number; y: number; z: number }
  | { t: 'topple'; side: PanelSide; count: number; x: number; y: number; z: number }
  | { t: 'break'; part: number; cause: 'ball' | 'blast' | 'debris' | 'overload' | 'land'; ball: number; x: number; y: number; z: number }
  | { t: 'knock'; part: number; ball: number; x: number; y: number; z: number }
  | { t: 'release'; part: number }
  | { t: 'creak'; part: number }
  | { t: 'land'; part: number; speed: number; x: number; y: number; z: number }
  | { t: 'collapse'; count: number; x: number; y: number; z: number; roof: number; floor: number }
  | { t: 'blast'; ball: number; x: number; y: number; z: number; r: number; stick?: number; grade?: Grade | 'lit' | 'crate'; depth?: number; inside?: boolean; weak?: WeakKind; placed?: boolean }
  | { t: 'toss'; stick: number; side: -1 | 0 | 1; crate: boolean; launcher: boolean }
  | { t: 'dud'; stick: number; x: number; z: number; crate: boolean; inert: boolean }
  /** A stick left on the lawn is spent: a live one's fuse burns out, a dud is just a dud. */
  | { t: 'out'; stick: number; x: number; z: number; dud: boolean }
  | { t: 'fired'; slug: number; club: ClubId }
  | { t: 'struck'; slug: number; club: ClubId; part: number; x: number; y: number; z: number; speed: number }
  | { t: 'bored'; slug: number; club: ClubId; part: number; x: number; y: number; z: number; glass: boolean }
  | { t: 'cut'; slug: number; x: number; y: number; z: number; dir: number }
  | { t: 'spent'; slug: number; club: ClubId; x: number; y: number; z: number; hit: boolean }
  | { t: 'fizzle'; stick: number; x: number; y: number; z: number }
  | { t: 'punch'; stick: number; part: number; x: number; y: number; z: number; glass: boolean }
  | { t: 'weak'; kind: WeakKind; part: number; x: number; y: number; z: number }
  | { t: 'stickHit'; stick: number; ball: number; grade: Grade; x: number; y: number; z: number; power: number; crate: boolean }
  | { t: 'pass'; ball: number; x: number; y: number; z: number }
  | { t: 'enter'; ball: number; room: string }
  | { t: 'exit'; ball: number }
  | { t: 'leaves'; part: number; ball: number; x: number; y: number; z: number }
  | { t: 'retire'; ball: number; reason: RetireReason; x: number; y: number; z: number }
  | { t: 'seam'; ball: number; a: number; b: number; x: number; y: number; z: number };

/** Damage to a house, by part (World.damage). */
export interface HouseDamage {
  /** Parts no longer standing. */
  gone: number[];
  /** Parts still standing with some of their strength lost: id and hp left. */
  worn: Array<[number, number]>;
}

export interface Shot {
  ball: BallId;
  /** Degrees, 0 = straight at the house, positive = right. */
  yaw: number;
  /** Degrees above horizontal. */
  pitch: number;
  /** 0..1 */
  power: number;
  /**
   * How the ball was struck: the release timing error as a share of half a beat (sim/strike.ts).
   * 0 is pure, negative early (hook), positive late (slice). Left out, the shot is a plain hit.
   */
  strike?: number;
}

export interface ShotMods {
  /** Damage multiplier (Power Drive). */
  damage: number;
  /** Launch speed multiplier (Power Drive). */
  speed: number;
  /** Extra bounce for the first N contacts (Ricochet Boost). */
  bounceBonus: number;
  bounceHits: number;
  /** Golfers in the volley (Multi-Golfer); 1 = just you. */
  golfers: number;
}

export const NO_MODS: ShotMods = { damage: 1, speed: 1, bounceBonus: 0, bounceHits: 0, golfers: 1 };

export interface Ball {
  id: number;
  def: BallDef;
  golfer: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  alive: boolean;
  /** Seconds before it is launched (volleys are staggered). */
  delay: number;
  age: number;
  bounces: number;
  restT: number;
  /** Sideways curve (m/s²), only until the first contact. */
  hookX: number;
  hookZ: number;
  damage: number;
  bounceBonus: number;
  bounceHits: number;
  /** Distinct parts this ball has hit. */
  touched: Set<number>;
  room: string;
  wasInside: boolean;
  /** Which face of the house the ball came in through. */
  entrySide: string;
  exited: boolean;
  inFoliage: number;
  launchX: number;
  launchY: number;
  launchZ: number;
  power: number;
  /** A drive (Dynamite Golf): the stick plane it was aimed at, where it crossed it, and whether it touched a stick. */
  planeZ?: number;
  /** What a hit on a stick does with it (Dynamite Golf). */
  shot?: StickShot;
  crossX?: number;
  crossY?: number;
  struck?: boolean;
  passed?: boolean;
}

export type WeakKind = 'crack' | 'tank' | 'beam';

/** A weak point of the house (Dynamite Golf): a stick going off right on it brings a lot down. */
export interface WeakSpot {
  kind: WeakKind;
  part: number;
  x: number;
  y: number;
  z: number;
  /** How deep in the house it sits, 0 at the front wall, 1 at the back. */
  depth: number;
  alive: boolean;
}

/** Where a flight state is, for the driven-stick stepper and its dry run. */
interface Flier {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  pen: number;
  flown: number;
  /** Seconds of flight before it goes off. */
  life: number;
  /** Where it last punched through: what it meets right there is the same hole, already paid for. */
  holeX?: number;
  holeY?: number;
  holeZ?: number;
}

/**
 * A stick of dynamite (or the whole crate). Tossed, it flies its throw and touches only balls and
 * the lawn. Hit, it is driven: a projectile that punches through what it can and goes off on what
 * it cannot. Unhit, it lies on the lawn live, and a blast near it sets it off.
 */
export interface Stick {
  id: number;
  th: Throw;
  crate: boolean;
  /** Seconds since it left the arm. */
  age: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  /** Where it was a step ago, for the swept ball test. */
  px: number;
  py: number;
  pz: number;
  alive: boolean;
  /** Hit: flying free along the shot, no longer on its toss. */
  driven: boolean;
  /** What it can still punch through (driven). */
  pen: number;
  /** Seconds since it was hit (driven). */
  flown: number;
  /** Its fuse once driven: seconds of flight before it goes off. */
  life: number;
  /** Lying on the lawn: unhit, or a dud that thudded. A live one smokes there until its fuse burns out, and a blast near it can still set it off. */
  grounded: boolean;
  /** When it came down on the lawn (sim time). */
  downAt: number;
  /** No fuse: it never goes off. */
  dud: boolean;
  /** When it goes off (sim time), or -1 while nothing has lit it. */
  fuse: number;
  /** What it goes off with, set by whatever lit it. */
  charge: Charge;
  grade: Grade | 'lit' | 'crate';
  /** The ball that hit it (0 if a blast lit it). */
  by: number;
}

/**
 * A placed shot in the air or in the house (sim/shot.ts). It flies to its mark, then does what its
 * club does: a blast digs in and goes off, a drill goes straight through, a sweep opens along the wall.
 */
export interface Slug {
  id: number;
  club: ClubId;
  alive: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ax: number;
  az: number;
  age: number;
  /** It has met the house: from here it goes straight, and pays for what it breaks. */
  hit: boolean;
  /** Metres of reach (or of cut) left. */
  left: number;
  /** Heading once it has hit (unit). */
  dx: number;
  dy: number;
  dz: number;
  bend: number;
  /** A sweep's two ends, running apart along the wall. */
  ends: Array<{ dir: -1 | 1; at: number; left: number; alive: boolean }>;
  /** The wall a sweep cuts: the axis it runs along, and the plane of its face. */
  axis: 'x' | 'z';
  inward: number;
  /** What a drill has cracked on its way. */
  cracked: Set<number>;
}

/** Where a shot would go, without firing it. */
export interface SlugPath {
  /** The flight to the first thing it touches: x, y, z in turn. */
  flight: number[];
  /** Where it first touches something, or null if it never does. */
  at: { x: number; y: number; z: number } | null;
  /** In the house: the line of a blast or a drill, or the two ends of a cut. */
  inside: number[];
  axis: 'x' | 'z';
}

export interface Debris {
  part: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  wx: number;
  wy: number;
  wz: number;
  mass: number;
  age: number;
  still: number;
  /** World half extents of the rotated box. */
  ex: number;
  ey: number;
  ez: number;
  restOn: number;
  asleep: boolean;
}

export interface Contact {
  part: Part;
  nx: number;
  ny: number;
  nz: number;
  depth: number;
  /** Contact point. */
  px: number;
  py: number;
  pz: number;
}

/** What losing some parts would bring down (World.projectLoss). */
export interface Projection {
  /** House parts that would go, not counting the ones removed. */
  count: number;
  weight: number;
  /** Roof sections that would go. */
  roof: number;
  /** Parts the roof rests on (wall top, gable tops) that would go, the removed ones included. */
  roofSupport: number;
  /** Every part that would go, not counting the ones removed. */
  parts: number[];
  /**
   * The ones of those that only go once a gas bottle does (forecast only): its blast, and
   * everything that follows from it. The rest go from the structure alone: support lost, or
   * the load moving onto them. A bottle's chain is the less certain part of a forecast.
   */
  chained: number[];
  /** Roof sections among chained. */
  roofChained: number;
}

export interface WeakPoint {
  part: number;
  count: number;
  /** Roof sections the projection takes with it. */
  roof: number;
}

export interface SeamInfo {
  other: Part | null;
  /** Distance from the joint, m. */
  dist: number;
}

const CELL = 1;
const key = (ix: number, iy: number, iz: number): number => ((ix + 64) * 128 + (iy + 8)) * 128 + (iz + 64);

/** Launch velocity for a shot. */
export function launchVelocity(def: BallDef, shot: Shot, mods: ShotMods = NO_MODS, yawOffset = 0): { vx: number; vy: number; vz: number; speed: number } {
  const st = strikeEffect(shot.strike);
  const speed = (def.minSpeed + clamp(shot.power, 0, 1) * (def.maxSpeed - def.minSpeed)) * mods.speed * st.speed;
  const yaw = (shot.yaw + yawOffset + st.yaw) * DEG;
  const pitch = (shot.pitch + st.pitch) * DEG;
  return { vx: Math.sin(yaw) * Math.cos(pitch) * speed, vy: Math.sin(pitch) * speed, vz: -Math.cos(yaw) * Math.cos(pitch) * speed, speed };
}

/**
 * The sideways pull on a ball in flight until it first touches something (m/s², x and z): the
 * Power ball's hook at a hard pull, and a mishit's hook or slice (sim/strike.ts). The same for
 * the flight, the aim guide and the aim solver.
 */
export function flightCurve(def: BallDef, shot: Shot, yawOffset = 0): { x: number; z: number } {
  const side = def.hook * Math.max(0, shot.power - 0.8) / 0.2 + strikeEffect(shot.strike).curve;
  const yaw = (shot.yaw + yawOffset) * DEG;
  return { x: Math.cos(yaw) * side, z: Math.sin(yaw) * side };
}

/** Golfer tee positions for a volley of n golfers. */
export function golferSpots(info: HouseInfo, n: number): Array<{ x: number; z: number }> {
  if (n <= 1) return [{ x: info.tee.x, z: info.tee.z }];
  const gap = 2.8;
  return Array.from({ length: n }, (_, i) => ({ x: info.tee.x + (i - (n - 1) / 2) * gap, z: info.tee.z + Math.abs(i - (n - 1) / 2) * 0.6 }));
}

export class World {
  readonly parts: Part[];
  readonly info: HouseInfo;
  readonly rng: Rng;
  balls: Ball[] = [];
  debris: Debris[] = [];
  events: SimEvent[] = [];
  time = 0;
  wind = { x: 0, z: 0 };
  /** When each overloaded part will give way. */
  pending = new Map<number, number>();
  /** Gas bottles that have been set off, and when they go. */
  fuses = new Map<number, number>();
  /** The finale (letGo): ground-course pieces taken out on a schedule, and when each goes. */
  condemned = new Map<number, number>();
  /** How hard falling pieces hit (from the house spec). */
  readonly cascade: number;
  /** How big a hole a ball knocks (from the house spec). */
  readonly punch: number;
  private splash: Part[] = [];
  load: Float64Array;
  private grid = new Map<number, number[]>();
  private stamp: Uint32Array;
  private stampN = 1;
  private dirty = false;
  private nextBall = 1;
  /** Dynamite in the air (Dynamite Golf). Always empty in Classic. */
  sticks: Stick[] = [];
  private nextStick = 1;
  /** Placed shots (sim/shot.ts). Empty in every other mode. */
  slugs: Slug[] = [];
  private nextSlug = 1;
  /** How much sooner a part near its limit gives (SHOT_TUNING.bite); 0 outside placed shots. */
  bite = 0;
  /** How hard each part's leg is pressed, 0..1 (sim/stability.ts), when the house has legs to read. */
  press: Float32Array | null = null;
  /** The combo multiplier for the hit the ball in the air will make: the round sets it at the swing. */
  comboMult = 1;
  /** Weak points of the house (Dynamite Golf). */
  weak: WeakSpot[] = [];
  /** The house as depth sees it (Dynamite Golf): the front wall's face, its depth and size. */
  dyn: { wallZ: number; depth: number; halfW: number; ridgeY: number; wallTop: number } | null = null;
  private pose: StickPose = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, down: false };
  private resting = new Map<number, number[]>();
  private heights: Float32Array;
  private lastBlast = { x: 0, y: 0, z: 0, t: -10, r: 0 };
  private debrisIndex = new Map<number, Debris>();
  /** Total weight of house parts, for the destruction percentage. */
  readonly houseWeight: number;
  /** The walls as panels that brace each other (golf holes; empty elsewhere), and when each leaning one goes over. */
  readonly panels: readonly Panel[];
  readonly leaning = new Map<number, number>();
  /** Parts sorted so everything comes after what it rests on. */
  private readonly supportOrder: number[];

  constructor(spec: HouseSpec, yard: YardSpec, seed = 1) {
    const { parts, info } = buildLevel(spec, yard);
    this.parts = parts;
    this.info = info;
    this.rng = new Rng(seed);
    this.cascade = info.cascade;
    this.punch = info.punch;
    // Strength thins the walls only: lintels, columns and beams keep what they were built with.
    if (info.strength !== 1) for (const p of this.parts) if (p.kind === 'brick' && p.capacity < 1e8) p.capacity *= info.strength;
    this.stamp = new Uint32Array(parts.length);
    this.load = new Float64Array(parts.length);
    this.heights = new Float32Array(HF_NX * HF_NZ);
    for (const p of parts) this.insert(p);
    this.houseWeight = parts.reduce((s, p) => s + (p.house ? scoreWeight(p) : 0), 0);
    this.supportOrder = supportOrder(parts);
    this.panels = info.brace > 0 ? buildPanels(parts, info) : [];
    this.solve(false);
  }

  // ------------------------------------------------------------------ grid

  private insert(p: Part): void {
    const b = partBox(p);
    for (let ix = Math.floor(b.minX / CELL); ix <= Math.floor(b.maxX / CELL); ix++)
      for (let iy = Math.floor(b.minY / CELL); iy <= Math.floor(b.maxY / CELL); iy++)
        for (let iz = Math.floor(b.minZ / CELL); iz <= Math.floor(b.maxZ / CELL); iz++) {
          const k = key(ix, iy, iz);
          let list = this.grid.get(k);
          if (!list) this.grid.set(k, (list = []));
          list.push(p.id);
        }
  }

  /** Intact parts whose cells overlap the box. */
  query(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number, out: Part[]): Part[] {
    out.length = 0;
    const s = ++this.stampN;
    for (let ix = Math.floor(minX / CELL); ix <= Math.floor(maxX / CELL); ix++)
      for (let iy = Math.floor(minY / CELL); iy <= Math.floor(maxY / CELL); iy++)
        for (let iz = Math.floor(minZ / CELL); iz <= Math.floor(maxZ / CELL); iz++) {
          const list = this.grid.get(key(ix, iy, iz));
          if (!list) continue;
          for (const id of list) {
            if (this.stamp[id] === s) continue;
            this.stamp[id] = s;
            const p = this.parts[id] as Part;
            if (p.state === PartState.Intact) out.push(p);
          }
        }
    return out;
  }

  // ------------------------------------------------------------- shooting

  /** Fires a shot: one ball, a fan of balls, or a volley from several golfers. Returns the new balls. */
  launch(shot: Shot, mods: ShotMods = NO_MODS): Ball[] {
    const def = BALLS[shot.ball];
    const spots = golferSpots(this.info, mods.golfers);
    const out: Ball[] = [];
    spots.forEach((spot, g) => {
      for (let i = 0; i < def.count; i++) {
        const off = def.count > 1 ? (i - (def.count - 1) / 2) * def.spread : 0;
        const pitchOff = def.count > 1 ? (i % 2 === 0 ? 0 : 1.6) : 0;
        const v = launchVelocity(def, { ...shot, pitch: shot.pitch + pitchOff }, mods, off);
        const curve = flightCurve(def, shot, off);
        const b: Ball = {
          id: this.nextBall++,
          def,
          golfer: g,
          x: spot.x,
          y: def.radius + 0.04,
          z: spot.z,
          vx: v.vx,
          vy: v.vy,
          vz: v.vz,
          alive: true,
          delay: g * 0.22,
          age: 0,
          bounces: 0,
          restT: 0,
          hookX: curve.x,
          hookZ: curve.z,
          damage: def.damage * mods.damage * strikeEffect(shot.strike).damage,
          bounceBonus: mods.bounceBonus,
          bounceHits: mods.bounceHits,
          touched: new Set(),
          room: '',
          wasInside: false,
          entrySide: '',
          exited: false,
          inFoliage: -1,
          launchX: spot.x,
          launchY: def.radius + 0.04,
          launchZ: spot.z,
          power: shot.power,
        };
        this.balls.push(b);
        out.push(b);
      }
    });
    return out;
  }

  /**
   * A drive (Dynamite Golf): one driver ball, launched so that it passes through (tx, ty) on the
   * stick plane exactly driveTime(power) after it leaves the tee, wherever the spot is. No drag,
   * no hook, no wind: fast, flat and straight.
   */
  drive(tx: number, ty: number, tz: number, T: number, shot?: StickShot): Ball {
    const def = BALLS.driver;
    const spot = golferSpots(this.info, 1)[0] as { x: number; z: number };
    const y0 = def.radius + 0.04;
    const planeZ = tz;
    const power = shot?.power ?? 1;
    const vx = (tx - spot.x) / T;
    const vy = (ty - y0) / T + 0.5 * GRAVITY * T;
    const vz = (planeZ - spot.z) / T;
    const speed = Math.hypot(vx, vy, vz);
    const b: Ball = {
      id: this.nextBall++,
      def,
      golfer: 0,
      x: spot.x,
      y: y0,
      z: spot.z,
      vx,
      vy,
      vz,
      alive: true,
      delay: 0,
      age: 0,
      bounces: 0,
      restT: 0,
      hookX: 0,
      hookZ: 0,
      // A miss carries on into the house. Scaled so that it lands like a Classic standard ball, not like something doing 90 m/s.
      damage: (MISS_SPEED / speed) * (MISS_SPEED / speed),
      bounceBonus: 0,
      bounceHits: 0,
      touched: new Set(),
      room: '',
      wasInside: false,
      entrySide: '',
      exited: false,
      inFoliage: -1,
      launchX: spot.x,
      launchY: y0,
      launchZ: spot.z,
      power,
      planeZ,
      shot,
    };
    this.balls.push(b);
    return b;
  }

  /** Throws a stick (or the crate) along a throw. */
  toss(th: Throw, crate = false): Stick {
    const s: Stick = { id: this.nextStick++, th, crate, age: 0, x: th.x0, y: th.y0, z: th.z0, vx: th.vx, vy: th.vy, vz: th.vz, px: th.x0, py: th.y0, pz: th.z0, alive: true, driven: false, pen: 0, flown: 0, life: 0, grounded: false, downAt: 0, dud: th.dud, fuse: -1, charge: crate ? CRATE_CHARGE : chargeFor('lit', 1, 1), grade: crate ? 'crate' : 'lit', by: 0 };
    this.sticks.push(s);
    this.events.push({ t: 'toss', stick: s.id, side: th.side, crate, launcher: th.kind !== 'crosser' });
    return s;
  }

  get activeSticks(): number {
    let n = 0;
    for (const s of this.sticks) if (s.alive) n++;
    return n;
  }

  get activeBalls(): number {
    let n = 0;
    for (const b of this.balls) if (b.alive) n++;
    return n;
  }

  get activeDebris(): number {
    let n = 0;
    for (const d of this.debris) if (!d.asleep) n++;
    return n;
  }

  /** Nothing is moving and nothing is about to give way. */
  get settled(): boolean {
    return this.activeBalls === 0 && this.activeDebris === 0 && this.pending.size === 0 && this.fuses.size === 0 && this.condemned.size === 0 && this.leaning.size === 0 && !this.dirty && (this.sticks.length === 0 || this.activeSticks === 0) && !this.slugs.some((s) => s.alive);
  }

  // -------------------------------------------------------------- stepping

  step(dt = DT): void {
    this.time += dt;
    if (this.sticks.length) {
      this.stepSticks(dt);
      for (const b of this.balls) if (b.alive) this.stepDrive(b, dt);
    } else for (const b of this.balls) if (b.alive) this.stepBall(b, dt);
    if (this.slugs.length) this.stepSlugs(dt);
    this.stepDebris(dt);
    for (const [id, at] of this.pending) {
      if (this.time >= at) {
        this.pending.delete(id);
        const p = this.parts[id] as Part;
        if (p.state === PartState.Intact) this.breakPart(p, 'overload', 0);
      }
    }
    for (const [id, at] of this.fuses) {
      if (this.time >= at) {
        this.fuses.delete(id);
        this.explode(id);
      }
    }
    for (const [id, at] of this.condemned) {
      if (this.time >= at) {
        this.condemned.delete(id);
        const p = this.parts[id] as Part;
        if (p.state !== PartState.Intact) continue;
        if (p.kind === 'door' || p.kind === 'frame') this.keelOver(p);
        else this.breakPart(p, 'overload', 0);
      }
    }
    for (const [id, at] of this.leaning) {
      if (this.time >= at) {
        this.leaning.delete(id);
        this.topple(this.panels[id] as Panel);
      }
    }
    if (this.dirty) this.solve(true);
  }

  /**
   * The finale: the job is done, so the rest of the house goes. The bottom courses of every wall,
   * partition and post are taken out in a quick ripple, front to back, and the support solver does
   * the rest: everything above has nothing left to stand on and comes down as it would from any
   * shot. Returns how many pieces were taken out. Deterministic, like everything here.
   */
  letGo(seconds = 1.1): number {
    const top = FOUNDATION_TOP + 0.35;
    const cut = this.parts.filter((p) => p.house && p.state === PartState.Intact && p.mat !== 'foundation' && Number.isFinite(p.hp) && (p.kind === 'brick' || p.kind === 'partition' || p.kind === 'column' || p.kind === 'lintel' || p.kind === 'stair') && p.y - p.hy < top);
    // Front first, then back through the house; across each wall from the middle out.
    cut.sort((a, b) => b.z - a.z || Math.abs(a.x) - Math.abs(b.x) || a.id - b.id);
    cut.forEach((p, i) => this.condemned.set(p.id, this.time + 0.05 + (i / Math.max(1, cut.length)) * seconds));
    // The front door has never held anything up and has not noticed. A beat after the rest it goes too, flat on its face, frame and all.
    const door = this.parts.find((p) => p.house && p.kind === 'door' && p.state === PartState.Intact);
    if (door) for (const p of this.parts) if (p === door || (p.kind === 'frame' && p.state === PartState.Intact && Math.abs(p.x - door.x) < door.hx + 0.2 && Math.abs(p.z - door.z) < 0.3)) this.condemned.set(p.id, this.time + seconds + DOOR_WAITS);
    return cut.length;
  }

  /** The front door falls outward about its sill. */
  private keelOver(p: Part): void {
    const d = this.release(p);
    const h = Math.max(0, p.y - FOUNDATION_TOP);
    d.wx = DOOR_SPIN;
    d.vz = DOOR_SPIN * h;
  }

  /** What has been done to the house, small enough to keep in a save. Rubble is not kept: it has been carted off by the time anybody comes back. */
  damage(): HouseDamage {
    const gone: number[] = [];
    const worn: HouseDamage['worn'] = [];
    for (const p of this.parts) {
      if (p.state !== PartState.Intact) gone.push(p.id);
      else if (p.hp < (p.fault === undefined ? p.hp0 : p.hp0 * FAULT_HP)) worn.push([p.id, Math.max(0.01, Math.floor(p.hp * 100 + 1e-6) / 100)]);
    }
    return { gone, worn };
  }

  /** Puts a freshly built house back the way it was left. */
  restore(d: HouseDamage): void {
    for (const id of d.gone) {
      const p = this.parts[id];
      if (!p) continue;
      p.state = PartState.Gone;
      if (p.fault !== undefined) this.running.add(p.fault);
    }
    for (const [id, hp] of d.worn) {
      const p = this.parts[id];
      if (p) p.hp = Math.min(p.hp, Math.max(0.01, hp));
    }
    this.solve(false);
  }

  /**
   * A storey gives way: everything that stands on its floor is cut at the ankles in a quick ripple,
   * from the leg that went first outward, and what is above has nothing left to stand on.
   */
  buckle(storey: number, x: number, z: number, seconds = 0.7): void {
    const base = FOUNDATION_TOP + storey * STOREY_H;
    const cut = this.parts.filter((p) => p.house && p.state === PartState.Intact && p.mat !== 'slab' && p.kind !== 'foundation' && Number.isFinite(p.hp) && (p.kind === 'brick' || p.kind === 'partition' || p.kind === 'column' || p.kind === 'lintel' || p.kind === 'stair') && p.y - p.hy < base + 0.35 && p.y + p.hy > base + 0.02);
    const d = (p: Part): number => Math.hypot(p.x - x, p.z - z);
    const far = Math.max(1, ...cut.map(d));
    for (const p of cut) this.condemned.set(p.id, this.time + 0.02 + (d(p) / far) * seconds);
  }

  /** Runs until everything is still (or the time cap). Used by tests and the level checker. */
  runUntilSettled(maxSeconds = 20): void {
    const end = this.time + maxSeconds;
    while (this.time < end) {
      this.step();
      if (this.settled) break;
    }
    if (!this.settled) this.forceSettle();
  }

  /** Puts every moving thing to rest where it is. */
  forceSettle(): void {
    for (const b of this.balls) if (b.alive) this.retire(b, 'time');
    for (const d of this.debris) if (!d.asleep) this.sleep(d);
    for (const [id] of [...this.pending, ...this.condemned]) {
      const p = this.parts[id] as Part;
      if (p.state === PartState.Intact) this.breakPart(p, 'overload', 0);
    }
    this.pending.clear();
    this.condemned.clear();
    for (const id of this.leaning.keys()) this.topple(this.panels[id] as Panel);
    this.leaning.clear();
    // Dynamite still in the air: what is lit or driven goes off, the rest is a dud.
    for (const s of this.sticks) if (s.alive) s.fuse >= 0 || s.driven ? this.setOff(s) : (s.alive = false);
    // Lit bottles go off now; one can light another, so keep going until none are left.
    for (let guard = 0; this.fuses.size && guard < 50; guard++) {
      const id = this.fuses.keys().next().value as number;
      this.fuses.delete(id);
      this.explode(id);
    }
    if (this.dirty) this.solve(true);
    for (const d of this.debris) if (!d.asleep) this.sleep(d);
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  // ----------------------------------------------------------------- balls

  private retire(b: Ball, reason: RetireReason): void {
    b.alive = false;
    this.events.push({ t: 'retire', ball: b.id, reason, x: b.x, y: b.y, z: b.z });
  }

  private tmp: Part[] = [];

  /** Deepest contact between a sphere and the intact solid parts. */
  contactAt(x: number, y: number, z: number, r: number, skipSoft = true): Contact | null {
    const list = this.query(x - r, y - r, z - r, x + r, y + r, z + r, this.tmp);
    let best: Contact | null = null;
    for (const p of list) {
      if (!p.solid || (skipSoft && p.soft)) continue;
      const c = sphereBox(p, x, y, z, r);
      if (c && (!best || c.depth > best.depth)) best = c;
    }
    return best;
  }

  /** Seam check for a contact on a brick face: is the contact point on a mortar joint with a standing neighbour? */
  seamAt(c: Contact): SeamInfo {
    const p = c.part;
    if (p.kind !== 'brick' && p.kind !== 'foundation') return { other: null, dist: Infinity };
    // Local contact point (bricks have no tilt).
    const qx = c.px - p.x;
    const qy = c.py - p.y;
    const qz = c.pz - p.z;
    const ax = Math.abs(c.nx);
    const ay = Math.abs(c.ny);
    const az = Math.abs(c.nz);
    // Face axes: the two that are not the normal.
    const axes: Array<['x' | 'y' | 'z', number, number]> = [];
    if (!(ax >= ay && ax >= az)) axes.push(['x', qx, p.hx]);
    if (!(ay > ax && ay >= az)) axes.push(['y', qy, p.hy]);
    if (!(az > ax && az > ay)) axes.push(['z', qz, p.hz]);
    let bestAxis: 'x' | 'y' | 'z' = 'x';
    let bestDist = Infinity;
    let sign = 1;
    for (const [axis, q, h] of axes) {
      const d = h - Math.abs(q);
      if (d < bestDist) {
        bestDist = d;
        bestAxis = axis;
        sign = q >= 0 ? 1 : -1;
      }
    }
    if (bestDist > SEAM_TOL) return { other: null, dist: bestDist };
    const step = bestDist + 0.05;
    const tx = c.px + (bestAxis === 'x' ? sign * step : 0) - c.nx * 0.05;
    const ty = c.py + (bestAxis === 'y' ? sign * step : 0) - c.ny * 0.05;
    const tz = c.pz + (bestAxis === 'z' ? sign * step : 0) - c.nz * 0.05;
    const list = this.query(tx, ty, tz, tx, ty, tz, this.tmp);
    for (const q of list) {
      if (q === p || (q.kind !== 'brick' && q.kind !== 'foundation') || q.bond !== p.bond) continue;
      if (Math.abs(tx - q.x) <= q.hx + 1e-3 && Math.abs(ty - q.y) <= q.hy + 1e-3 && Math.abs(tz - q.z) <= q.hz + 1e-3) return { other: q, dist: bestDist };
    }
    return { other: null, dist: bestDist };
  }

  private stepBall(b: Ball, dt: number): void {
    if (b.delay > 0) {
      b.delay -= dt;
      return;
    }
    if (b.age === 0) this.events.push({ t: 'launch', ball: b.id, x: b.x, y: b.y, z: b.z, golfer: b.golfer });
    b.age += dt;
    const def = b.def;
    const r = def.radius;
    const speed0 = Math.hypot(b.vx, b.vy, b.vz);
    const n = Math.max(1, Math.ceil((speed0 * dt) / (r * 0.45)));
    const h = dt / n;
    let grounded = false;
    for (let i = 0; i < n && b.alive; i++) {
      // Forces: gravity, drag, wind, hook (until the first contact).
      const sp = Math.hypot(b.vx, b.vy, b.vz);
      const drag = def.drag * sp;
      b.vx += (-drag * b.vx + this.wind.x + (b.bounces === 0 ? b.hookX : 0)) * h;
      b.vy += (-drag * b.vy - GRAVITY) * h;
      b.vz += (-drag * b.vz + this.wind.z + (b.bounces === 0 ? b.hookZ : 0)) * h;
      b.x += b.vx * h;
      b.y += b.vy * h;
      b.z += b.vz * h;

      // Foliage: slows the ball and nudges it.
      const soft = this.query(b.x - r, b.y - r, b.z - r, b.x + r, b.y + r, b.z + r, this.tmp).find((p) => p.soft && insideEllipsoid(p, b.x, b.y, b.z));
      if (soft) {
        const k = Math.max(0, 1 - 2.6 * h);
        b.vx *= k;
        b.vy *= k;
        b.vz *= k;
        if (b.inFoliage !== soft.id) {
          b.inFoliage = soft.id;
          const a = (this.rng.next() - 0.5) * 0.5;
          const c = Math.cos(a);
          const s = Math.sin(a);
          const vx = b.vx * c - b.vz * s;
          b.vz = b.vx * s + b.vz * c;
          b.vx = vx;
          this.events.push({ t: 'leaves', part: soft.id, ball: b.id, x: b.x, y: b.y, z: b.z });
        }
      } else b.inFoliage = -1;

      // Ground.
      if (b.y - r < 0) {
        const paved = this.info.paving.some((p) => b.x >= p.minX && b.x <= p.maxX && b.z >= p.minZ && b.z <= p.maxZ);
        b.y = r;
        const vn = -b.vy;
        if (def.blastRadius > 0 && vn > 3) {
          this.detonate(b, b.x, 0, b.z);
          return;
        }
        const e = clamp((paved ? 0.55 : 0.36) * def.bounce, 0, 0.92);
        if (vn > 1.1) {
          b.vy = vn * e;
          const grip = (paved ? 0.12 : 0.28) * def.grip;
          b.vx *= 1 - grip;
          b.vz *= 1 - grip;
          if (vn > 2) this.events.push({ t: 'ground', ball: b.id, x: b.x, y: 0, z: b.z, speed: vn, paved });
          b.bounces++;
        } else {
          b.vy = Math.max(0, b.vy);
          grounded = true;
        }
      }

      const c = this.contactAt(b.x, b.y, b.z, r);
      if (c) {
        this.resolveHit(b, c);
        if (!b.alive) return;
        if (c.ny > 0.6) grounded = true;
      }
    }

    // Rolling friction on the ground or a floor.
    if (grounded) {
      const hs = Math.hypot(b.vx, b.vz);
      if (hs > 0) {
        const dec = Math.min(hs, (2.2 * Math.max(0.4, def.grip) + 0.5) * dt);
        b.vx -= (b.vx / hs) * dec;
        b.vz -= (b.vz / hs) * dec;
      }
    }

    // Where is it: inside the house, which room.
    const inn = this.info.interior;
    const inside = b.x > inn.minX && b.x < inn.maxX && b.z > inn.minZ && b.z < inn.maxZ && b.y > inn.minY && b.y < inn.maxY;
    if (inside) {
      const room = this.info.rooms.find((rm) => b.x >= rm.box.minX && b.x <= rm.box.maxX && b.y >= rm.box.minY && b.y <= rm.box.maxY)?.id ?? 'inside';
      if (!b.wasInside) b.entrySide = sideOf(inn, b.x, b.y, b.z);
      if (room !== b.room) {
        b.room = room;
        this.events.push({ t: 'enter', ball: b.id, room });
      }
      b.wasInside = true;
    } else if (b.wasInside && !b.exited && b.room) {
      b.room = '';
      // Only a different side counts as going through; bouncing back out the way it came does not.
      if (sideOf(inn, b.x, b.y, b.z) !== b.entrySide) {
        b.exited = true;
        this.events.push({ t: 'exit', ball: b.id });
      }
    } else b.room = '';

    // Retire: out of the lot, at rest, or too old.
    const bd = this.info.bounds;
    if (b.x < bd.minX || b.x > bd.maxX || b.z < bd.minZ || b.z > bd.maxZ || b.y < bd.minY || b.y > bd.maxY) return this.retire(b, 'out');
    const sp = Math.hypot(b.vx, b.vy, b.vz);
    b.restT = sp < 0.45 ? b.restT + dt : 0;
    if (b.restT > 0.45) return this.retire(b, 'rest');
    if (b.age > def.lifetime) return this.retire(b, 'time');
  }

  private resolveHit(b: Ball, c: Contact): void {
    const def = b.def;
    const p = c.part;
    const m = MATERIALS[p.mat];
    // A drive goes straight through the garden: the gnome flies, the ball does not notice.
    if (def.plow && p.knock) {
      this.knockLoose(p, b.id, c.px, c.py, c.pz, b, false);
      return;
    }
    // Push out of the surface.
    b.x += c.nx * c.depth;
    b.y += c.ny * c.depth;
    b.z += c.nz * c.depth;
    const vn = -(b.vx * c.nx + b.vy * c.ny + b.vz * c.nz);
    if (vn <= 0) return;
    const speed = Math.hypot(b.vx, b.vy, b.vz);

    if (def.blastRadius > 0 && vn > 3) {
      this.detonate(b, c.px, c.py, c.pz);
      return;
    }

    // Damage from the normal component of the impact.
    const raw = 0.5 * def.mass * vn * vn * DAMAGE_K * b.damage;
    const significant = vn > 1.5;
    let broke = false;
    let absorbed = 0;
    let seamWith = -1;
    if (significant) {
      b.touched.add(p.id);
      const cos = vn / Math.max(1e-6, speed);
      let targets: Part[] = [p];
      if (def.radius < 0.15 && cos >= Math.cos(SEAM_MAX_ANGLE * DEG)) {
        const seam = this.seamAt(c);
        if (seam.other) {
          targets = [p, seam.other];
          seamWith = seam.other.id;
          b.touched.add(seam.other.id);
          this.events.push({ t: 'seam', ball: b.id, a: p.id, b: seam.other.id, x: c.px, y: c.py, z: c.pz });
        }
      }
      const share = targets.length > 1 ? SEAM_SHARE : 1;
      let allBroke = true;
      for (const t of targets) {
        const before = t.hp;
        const res = this.damagePart(t, raw * share, 'ball', b.id, c.px, c.py, c.pz, b);
        if (res === 'broke') absorbed += Math.min(before, raw * share);
        else {
          allBroke = false;
          absorbed += raw * share;
        }
      }
      broke = allBroke;
      // A ball with punch takes the pieces around the one it hit, fading with distance: a hole, not a chip.
      if (this.punch > 1) {
        const r = PUNCH_REACH * this.punch;
        this.splash.length = 0;
        this.query(c.px - r, c.py - r, c.pz - r, c.px + r, c.py + r, c.pz + r, this.splash);
        for (const q of this.splash) {
          if (q === p || q.id === seamWith || q.state !== PartState.Intact || !q.solid) continue;
          const d = Math.hypot(q.x - c.px, q.y - c.py, q.z - c.pz);
          if (d >= r) continue;
          this.damagePart(q, raw * (1 - d / r) * 1.1, 'ball', b.id, q.x, q.y, q.z, b);
        }
      }
      // Heavy balls shove the parts around the one they hit.
      if (def.knock > 0) {
        for (const nb of [...p.lateral, ...p.supporting, ...p.groups.flat()]) {
          const q = this.parts[nb] as Part;
          if (q.state === PartState.Intact && q.solid) this.damagePart(q, raw * def.knock * 0.5, 'ball', b.id, q.x, q.y, q.z, b);
        }
      }
      this.events.push({ t: 'hit', ball: b.id, part: p.id, x: c.px, y: c.py, z: c.pz, speed: vn, broke, seam: seamWith });
    }

    const leftover = raw > 0 ? Math.max(0, 1 - absorbed / raw) : 0;
    if (broke && m.passable && leftover > 0.2) {
      // Clean through: keep going with what is left.
      const k = Math.sqrt(leftover) * m.passKeep;
      b.vx *= k;
      b.vy *= k;
      b.vz *= k;
      b.x -= c.nx * c.depth * 2;
      b.y -= c.ny * c.depth * 2;
      b.z -= c.nz * c.depth * 2;
      return;
    }
    // Bounce: reflect the normal component, scrub some tangential speed.
    let e = m.bounce * def.bounce;
    if (b.bounceHits > 0 && significant) {
      e += b.bounceBonus;
      b.bounceHits--;
    }
    if (b.bounces >= def.maxBounces) e *= 0.35;
    if (broke) e *= 0.5;
    e = clamp(e, 0, 0.95);
    if (vn < 1.1) e = 0;
    const tx = b.vx + vn * c.nx;
    const ty = b.vy + vn * c.ny;
    const tz = b.vz + vn * c.nz;
    const keep = 1 - clamp(m.grip * def.grip * (significant ? 1 : 0.15), 0, 0.9);
    b.vx = tx * keep + c.nx * vn * e;
    b.vy = ty * keep + c.ny * vn * e;
    b.vz = tz * keep + c.nz * vn * e;
    if (significant) b.bounces++;
  }

  /**
   * One blast, whatever set it off: the Charge ball, a gas bottle or a stick of dynamite. Everything
   * within R takes damage that falls off with distance, (5.5 f² · core + 0.4 f) · scale with
   * f = 1 - d/R, and anything it knocks loose is thrown outward from here. Dynamite in reach is
   * lit, the live sticks lying on the lawn included, so chains ripple.
   */
  private blast(x: number, y: number, z: number, R: number, core: number, scale: number, src: Ball | undefined, skip: number, stick?: Stick, meta?: { depth: number; inside: boolean; weak?: WeakKind }): void {
    const ball = src ? src.id : 0;
    this.events.push(stick ? { t: 'blast', ball, x, y, z, r: R, stick: stick.id, grade: stick.grade, depth: meta?.depth ?? 0, inside: meta?.inside ?? false, weak: meta?.weak } : meta ? { t: 'blast', ball, x, y, z, r: R, inside: meta.inside, placed: true } : { t: 'blast', ball, x, y, z, r: R });
    this.lastBlast = { x, y, z, t: this.time, r: R };
    // Outside, the house is mostly behind the blast and depth counts for less; inside, it is all around.
    const deep = stick && !meta?.inside ? DYNAMITE_TUNING.blast.outsideCarry : 1;
    for (const p of this.query(x - R, y - R, z - R / deep, x + R, y + R, z + R, [])) {
      if (p.soft || p.id === skip) continue;
      const bx = partBox(p);
      const d = Math.hypot(Math.max(bx.minX - x, 0, x - bx.maxX), Math.max(bx.minY - y, 0, y - bx.maxY), Math.max(bx.minZ - z, 0, (z - bx.maxZ) * deep));
      if (d > R) continue;
      const f = 1 - d / R;
      if (src) src.touched.add(p.id);
      // Dynamite sets a gas bottle off outright, wherever in its reach the bottle stands.
      if (stick && p.volatile && p.state === PartState.Intact) this.breakPart(p, 'blast', ball);
      else this.damagePart(p, (5.5 * f * f * core + 0.4 * f) * scale * (this.bite ? 1 + this.bite * this.strain(p) : 1), 'blast', ball, p.x, p.y, p.z, src);
    }
    for (const s of this.sticks) {
      if (s === stick || s.dud || !(s.alive || s.grounded) || Math.hypot(s.x - x, s.y - y, s.z - z) > R) continue;
      const at = this.time + CHAIN_FUSE + this.rng.next() * 0.06;
      if (s.fuse < 0 || at < s.fuse) s.fuse = at;
      if (s.grounded) s.alive = true;
    }
    if (!stick) return;
    // Glass goes a little beyond the damage: the windows blow out of a wall that is still standing.
    const G = R * TILES_BEYOND;
    for (const p of this.query(x - G, y - G, z - G, x + G, y + G, z + G, [])) {
      if (p.mat !== 'glass' && p.mat !== 'tile') continue;
      const d = Math.hypot(p.x - x, p.y - y, p.z - z);
      // And it lifts roof tiles from further off still, thinning with distance.
      if (p.mat === 'glass' ? d <= R * GLASS_BEYOND : d <= R * TILES_BEYOND && this.rng.next() < 1.15 - d / (R * TILES_BEYOND)) this.damagePart(p, 1, 'blast', ball, p.x, p.y, p.z);
    }
  }

  /** The Charge ball goes off where it lands. */
  private detonate(b: Ball, x: number, y: number, z: number): void {
    this.blast(x, y, z, b.def.blastRadius, b.damage, 1, b, -1);
    b.alive = false;
    this.events.push({ t: 'retire', ball: b.id, reason: 'blast', x, y, z });
  }

  // -------------------------------------------------------------- dynamite

  /** Moves the sticks: along their tosses, or driven once hit. Lit ones go off on time. */
  private stepSticks(dt: number): void {
    for (const s of this.sticks) {
      if (s.grounded && !s.alive) {
        // Left lying on the lawn: its fuse burns out and it is spent, so the lawn by the ring is
        // clear for the next toss. Until then a blast near it can still set it off.
        if (this.time - s.downAt > BURN_OUT) {
          s.grounded = false;
          this.events.push({ t: 'out', stick: s.id, x: s.x, z: s.z, dud: s.dud });
        }
        continue;
      }
      if (!s.alive) continue;
      s.px = s.x;
      s.py = s.y;
      s.pz = s.z;
      s.age += dt;
      if (s.grounded) {
        // A live stick on the lawn, lit by a blast: it goes off where it lies.
        if (s.fuse >= 0 && this.time >= s.fuse) this.setOff(s);
        continue;
      }
      if (s.driven) {
        if (this.fly(s, dt, null, s) !== 'fly') this.setOff(s);
        continue;
      }
      const p = stickAt(s.th, s.age, this.pose);
      s.x = p.x;
      s.y = p.y;
      s.z = p.z;
      s.vx = p.vx;
      s.vy = p.vy;
      s.vz = p.vz;
      if (p.down) {
        if (s.fuse >= 0) this.setOff(s);
        else {
          // Unhit: it thuds down and lies there. A live one can still be set off by a blast near it.
          s.alive = false;
          s.grounded = !s.crate;
          s.downAt = this.time;
          this.events.push({ t: 'dud', stick: s.id, x: s.x, z: s.z, crate: s.crate, inert: s.dud });
        }
        continue;
      }
      if (s.fuse >= 0 && this.time >= s.fuse) this.setOff(s);
    }
  }

  /** What punching through a part costs a driven stick. Infinity: it stops there. */
  private penCost(p: Part): number {
    if (p.volatile || !Number.isFinite(p.hp0) || p.kind === 'foundation') return Infinity;
    // A weak point takes the stick: it goes off right on it.
    if (this.weak.some((w) => w.alive && w.part === p.id)) return Infinity;
    if (p.knock) return 0.1;
    const P = DYNAMITE_TUNING.pen as Record<string, number>;
    return P[p.kind] ?? P.other ?? 0.7;
  }

  /**
   * One step of a driven stick (or of its dry run, with `gone` holding what the dry run has punched
   * through): gravity, then sub-steps short enough that it cannot pass through a wall unnoticed.
   * Through what it can afford, punching a hole; stopped by what it cannot, by the lawn, or by
   * its fuse. Returns how the step ended.
   */
  private fly(f: Flier, dt: number, gone: Set<number> | null, stick?: Stick): 'fly' | 'stop' | 'ground' | 'fuse' {
    const n = Math.max(1, Math.ceil((Math.hypot(f.vx, f.vy, f.vz) * dt) / 0.1));
    const h = dt / n;
    const r = DRIVEN_R;
    for (let i = 0; i < n; i++) {
      f.vy -= GRAVITY * h;
      f.x += f.vx * h;
      f.y += f.vy * h;
      f.z += f.vz * h;
      f.flown += h;
      if (f.y <= r) {
        f.y = r;
        return 'ground';
      }
      let best: Contact | null = null;
      for (const p of this.query(f.x - r, f.y - r, f.z - r, f.x + r, f.y + r, f.z + r, this.tmp)) {
        if (!p.solid || p.soft || gone?.has(p.id)) continue;
        const c = sphereBox(p, f.x, f.y, f.z, r);
        if (c && (!best || c.depth > best.depth)) best = c;
      }
      if (best) {
        const same = f.holeX !== undefined && Math.hypot(best.px - f.holeX, best.py - (f.holeY as number), best.pz - (f.holeZ as number)) < SAME_HOLE;
        const raw = this.penCost(best.part);
        const cost = same && Number.isFinite(raw) ? 0 : raw;
        if (f.pen < cost) {
          // Stopped: it goes off against the face it hit.
          f.x = best.px + best.nx * r * 0.5;
          f.y = best.py + best.ny * r * 0.5;
          f.z = best.pz + best.nz * r * 0.5;
          return 'stop';
        }
        f.pen -= cost;
        const glass = best.part.kind === 'glass';
        this.hole(best, gone, stick);
        if (!glass && !same) {
          f.holeX = best.px;
          f.holeY = best.py;
          f.holeZ = best.pz;
          const k = DYNAMITE_TUNING.pen.slow;
          f.vx *= k;
          f.vy *= k;
          f.vz *= k;
        }
      }
      if (f.flown >= f.life) return 'fuse';
    }
    return 'fly';
  }

  /** A driven stick punches through: the part it hit and what is right around it go. */
  private hole(c: Contact, gone: Set<number> | null, stick?: Stick): void {
    const R = DYNAMITE_TUNING.pen.hole;
    const glass = c.part.kind === 'glass';
    const take = (q: Part): void => {
      if (gone) gone.add(q.id);
      else if (q.knock) this.damagePart(q, 99, 'blast', 0, q.x, q.y, q.z);
      else this.breakPart(q, 'blast', 0, c.px, c.py, c.pz);
    };
    take(c.part);
    if (stick && !gone) this.events.push({ t: 'punch', stick: stick.id, part: c.part.id, x: c.px, y: c.py, z: c.pz, glass });
    if (glass) return;
    for (const q of this.query(c.px - R, c.py - R, c.pz - R, c.px + R, c.py + R, c.pz + R, [])) {
      if (q === c.part || !q.solid || q.soft || gone?.has(q.id) || q.volatile || !Number.isFinite(q.hp0) || q.kind === 'foundation') continue;
      if (Math.hypot(q.x - c.px, q.y - c.py, q.z - c.pz) < R) take(q);
    }
  }

  /**
   * Where a driven stick will go, without changing anything: the same stepper as the real flight,
   * so the arc drawn after a hit is the arc it flies. Points every 1/60 s, and where it ends.
   */
  predictDriven(s: Stick): { pts: number[]; end: { x: number; y: number; z: number }; depth: number; inside: boolean } {
    const f: Flier = { x: s.x, y: s.y, z: s.z, vx: s.vx, vy: s.vy, vz: s.vz, pen: s.pen, flown: s.flown, life: s.life };
    const gone = new Set<number>();
    const pts = [f.x, f.y, f.z];
    for (let i = 0; i < 240; i++) {
      const r = this.fly(f, 2 * DT, gone);
      pts.push(f.x, f.y, f.z);
      if (r !== 'fly') break;
    }
    const m = this.depthAt(f.x, f.y, f.z);
    return { pts, end: { x: f.x, y: f.y, z: f.z }, depth: m.depth, inside: m.inside };
  }

  /** How deep in the house a point is, and whether it is inside it. */
  depthAt(x: number, y: number, z: number): { depth: number; inside: boolean } {
    const d = this.dyn;
    if (!d) return { depth: 0, inside: false };
    return { depth: depthOf(z, d), inside: z < d.wallZ - 0.2 && Math.abs(x) < d.halfW && y < d.ridgeY };
  }

  /**
   * A stick goes off. Driven in deep, it is worth more; right on a weak point, much more, and the
   * weak point brings down what is around it. A dud only thuds.
   */
  private setOff(s: Stick): void {
    s.alive = false;
    s.grounded = false;
    if (s.dud && !s.crate) {
      this.events.push({ t: 'fizzle', stick: s.id, x: s.x, y: s.y, z: s.z });
      return;
    }
    let { reach, core } = s.charge;
    const at = this.depthAt(s.x, s.y, s.z);
    core *= depthMult(at.depth);
    const W = DYNAMITE_TUNING.weak;
    let weak: WeakSpot | null = null;
    if (s.grade !== 'lit') {
      let best = W.hit;
      for (const w of this.weak) {
        const p = this.parts[w.part] as Part;
        if (!w.alive || p.state !== PartState.Intact) continue;
        const bx = partBox(p);
        const d = Math.hypot(Math.max(bx.minX - s.x, 0, s.x - bx.maxX), Math.max(bx.minY - s.y, 0, s.y - bx.maxY), Math.max(bx.minZ - s.z, 0, s.z - bx.maxZ));
        if (d <= best) {
          best = d;
          weak = w;
        }
      }
    }
    if (weak) {
      reach *= W.reach;
      core *= W.core;
      this.popWeak(weak);
    }
    this.blast(s.x, s.y, s.z, reach, core, 1, undefined, -1, s, { depth: at.depth, inside: at.inside, weak: weak?.kind });
    this.dirty = true;
  }

  /**
   * A weak point taken out directly: the part goes (a gas bottle goes off), and so does the
   * structure in a column around it, from just under it to the top of the walls. What stood on that
   * has nothing left under it, and the support solver brings it down.
   */
  private popWeak(w: WeakSpot): void {
    w.alive = false;
    const p = this.parts[w.part] as Part;
    this.events.push({ t: 'weak', kind: w.kind, part: w.part, x: w.x, y: w.y, z: w.z });
    if (p.state === PartState.Intact) this.breakPart(p, 'blast', 0);
    const R = DYNAMITE_TUNING.weak.collapse;
    const top = (this.dyn?.wallTop ?? this.info.wallTop) + 0.4;
    for (const q of this.query(w.x - R, w.y - 1.2, w.z - R, w.x + R, top, w.z + R, [])) {
      if (!q.house || q.soft || q.volatile || !Number.isFinite(q.hp0) || q.kind === 'foundation' || q.kind === 'tile' || q.kind === 'deck' || q.kind === 'ridge') continue;
      if (Math.hypot(q.x - w.x, q.z - w.z) <= R) this.breakPart(q, 'blast', 0);
    }
  }

  // ---------------------------------------------------------- placed shots

  /** How close to its limit a part is, 0..1. */
  strain(p: Part): number {
    if (this.press) return this.press[p.id] as number;
    return p.capacity < 1e8 ? clamp((this.load[p.id] as number) / p.capacity, 0, 1) : 0;
  }

  /** Sends a placed shot on its way from the tee. */
  fire(swing: Swing): Slug {
    const s = this.slugFor(swing);
    s.id = this.nextSlug++;
    this.slugs.push(s);
    this.events.push({ t: 'fired', slug: s.id, club: s.club });
    return s;
  }

  private slugFor(swing: Swing): Slug {
    const f = flightTo(this.info.tee, swing);
    return { id: 0, club: swing.club, alive: true, x: f.x0, y: f.y0, z: f.z0, vx: f.vx, vy: f.vy, vz: f.vz, ax: f.ax, az: f.az, age: 0, hit: false, left: reachOf(swing.club, swing.power), dx: 0, dy: 0, dz: 0, bend: swing.bend, ends: [], axis: 'x', inward: -1, cracked: new Set() };
  }

  private stepSlugs(dt: number): void {
    for (const s of this.slugs) if (s.alive) this.stepSlug(s, dt, null);
  }

  /** One step of a shot, for real, or (with `gone` holding what it has been through) as a dry run that changes nothing. */
  private stepSlug(s: Slug, dt: number, gone: Set<number> | null): void {
    s.age += dt;
    if (s.ends.length) {
      this.stepCut(s, dt, gone);
      return;
    }
    const n = Math.max(1, Math.ceil((Math.hypot(s.vx, s.vy, s.vz) * dt) / 0.08));
    const h = dt / n;
    const r = SHOT_TUNING.radius;
    for (let i = 0; i < n && s.alive; i++) {
      if (!s.hit) {
        s.vx += s.ax * h;
        s.vz += s.az * h;
        s.vy -= GRAVITY * h;
      }
      s.x += s.vx * h;
      s.y += s.vy * h;
      s.z += s.vz * h;
      if (s.y < r) {
        s.y = r;
        return this.spend(s, gone);
      }
      const b = this.info.bounds;
      if (s.x < b.minX || s.x > b.maxX || s.z < b.minZ || s.z > b.maxZ + 1 || s.y > b.maxY) return this.spend(s, gone);
      if (s.hit) {
        s.left -= Math.hypot(s.vx, s.vy, s.vz) * h;
        if (s.left <= 0) return this.spend(s, gone);
      }
      let best: Contact | null = null;
      for (const p of this.query(s.x - r, s.y - r, s.z - r, s.x + r, s.y + r, s.z + r, this.tmp)) {
        // Decks are not solid to a ball, but a shot has to come through them.
        if (p.soft || gone?.has(p.id) || (!p.solid && p.kind !== 'deck')) continue;
        const c = sphereBox(p, s.x, s.y, s.z, r);
        if (c && (!best || c.depth > best.depth)) best = c;
      }
      if (!best) continue;
      const p = best.part;
      // The garden is only in the way of itself.
      if (!s.hit && p.knock && !p.house) {
        if (gone) gone.add(p.id);
        else this.knockLoose(p, 0, best.px, best.py, best.pz, undefined, false);
        continue;
      }
      if (!s.hit) {
        s.hit = true;
        const v = Math.max(1e-6, Math.hypot(s.vx, s.vy, s.vz));
        s.dx = s.vx / v;
        s.dy = s.vy / v;
        s.dz = s.vz / v;
        if (!gone) this.events.push({ t: 'struck', slug: s.id, club: s.club, part: p.id, x: best.px, y: best.py, z: best.pz, speed: v });
        if (s.club === 'sweep') {
          this.openCut(s, best);
          return;
        }
      }
      if (!Number.isFinite(p.hp0) || p.kind === 'foundation') return this.spend(s, gone);
      const cost = punchCost(p);
      // What it cannot get through, it stops against.
      if (s.left < cost) return this.spend(s, gone);
      s.left -= cost;
      this.bore(s, best, gone);
    }
  }

  /** A shot goes through a part: that part and what is close round the line give way. */
  private bore(s: Slug, c: Contact, gone: Set<number> | null): void {
    const T = SHOT_TUNING;
    const p = c.part;
    const glass = p.kind === 'glass';
    const R = s.club === 'drill' ? T.drill.hole * (1 + T.drill.stress * this.strain(p)) : T.blast.hole;
    const take = (q: Part): void => {
      if (gone) gone.add(q.id);
      else if (q.knock) this.damagePart(q, 99, 'blast', 0, q.x, q.y, q.z);
      else this.breakPart(q, 'blast', 0, c.px, c.py, c.pz);
    };
    if (!gone) this.events.push({ t: 'bored', slug: s.id, club: s.club, part: p.id, x: c.px, y: c.py, z: c.pz, glass });
    take(p);
    if (glass) return;
    for (const q of this.query(c.px - R, c.py - R, c.pz - R, c.px + R, c.py + R, c.pz + R, [])) {
      if (q === p || !q.solid || q.soft || isNew(q) || gone?.has(q.id) || !Number.isFinite(q.hp0) || q.kind === 'foundation' || q.kind === 'floor') continue;
      const b = partBox(q);
      if (Math.hypot(Math.max(b.minX - c.px, 0, c.px - b.maxX), Math.max(b.minY - c.py, 0, c.py - b.maxY), Math.max(b.minZ - c.pz, 0, c.pz - b.maxZ)) < R * 0.8 && Math.hypot(q.x - c.px, q.y - c.py, q.z - c.pz) < R + 0.12) take(q);
    }
    if (s.club !== 'drill' || gone) return;
    const C = T.drill.crack;
    for (const q of this.query(c.px - C, c.py - C, c.pz - C, c.px + C, c.py + C, c.pz + C, [])) {
      if (q.state !== PartState.Intact || !q.house || !q.solid || q.soft || q.volatile || q.knock || isNew(q) || !Number.isFinite(q.hp0) || s.cracked.has(q.id) || Math.hypot(q.x - c.px, q.y - c.py, q.z - c.pz) > C) continue;
      s.cracked.add(q.id);
      q.hp *= T.drill.keep;
    }
  }

  /** The chain meets the wall: its ends open along it, more of the cut going the way the shot was bent. */
  private openCut(s: Slug, c: Contact): void {
    s.axis = Math.abs(c.nx) > Math.abs(c.nz) ? 'z' : 'x';
    const n = s.axis === 'x' ? c.nz : c.nx;
    s.inward = n >= 0 ? -1 : 1;
    s.x = c.px;
    s.y = c.py;
    s.z = c.pz;
    s.vx = s.vy = s.vz = 0;
    const k = 0.5 + 0.5 * clamp(s.axis === 'x' ? s.bend : 0, -1, 1);
    s.ends = [
      { dir: 1, at: 0, left: s.left * k, alive: true },
      { dir: -1, at: 0, left: s.left * (1 - k), alive: true },
    ];
  }

  private stepCut(s: Slug, dt: number, gone: Set<number> | null): void {
    const T = SHOT_TUNING.sweep;
    const run = T.speed * dt;
    const n = Math.max(1, Math.ceil(run / 0.1));
    for (const e of s.ends) {
      for (let i = 0; i < n && e.alive; i++) {
        e.at += run / n;
        const a = (s.axis === 'x' ? s.x : s.z) + e.dir * e.at;
        const face = s.axis === 'x' ? s.z : s.x;
        const f0 = Math.min(face - s.inward * 0.15, face + s.inward * T.depth);
        const f1 = Math.max(face - s.inward * 0.15, face + s.inward * T.depth);
        const box: [number, number, number, number, number, number] = s.axis === 'x' ? [a - 0.05, s.y - T.halfH, f0, a + 0.05, s.y + T.halfH, f1] : [f0, s.y - T.halfH, a - 0.05, f1, s.y + T.halfH, a + 0.05];
        for (const q of this.query(...box, [])) {
          if (q.soft || gone?.has(q.id) || (!q.solid && q.kind !== 'deck')) continue;
          const b = partBox(q);
          if (b.maxX <= box[0] || b.minX >= box[3] || b.maxZ <= box[2] || b.minZ >= box[5]) continue;
          // Two courses, not every course it brushes.
          if (Math.min(b.maxY, box[4]) - Math.max(b.minY, box[1]) < Math.min(0.12, q.hy)) continue;
          const cost = cutCost(q);
          if (!Number.isFinite(q.hp0) || q.kind === 'foundation' || q.kind === 'slab' || e.left < cost) {
            if (q.kind === 'floor') continue;
            e.alive = false;
            break;
          }
          if (q.kind === 'floor') continue;
          e.left -= cost;
          if (gone) gone.add(q.id);
          else if (q.knock) this.damagePart(q, 99, 'blast', 0, q.x, q.y, q.z);
          else this.breakPart(q, 'blast', 0);
        }
        if (e.at >= T.run) e.alive = false;
      }
      if (!gone && e.alive) this.events.push({ t: 'cut', slug: s.id, x: s.axis === 'x' ? s.x + e.dir * e.at : s.x, y: s.y, z: s.axis === 'x' ? s.z : s.z + e.dir * e.at, dir: e.dir });
    }
    if (!s.ends.some((e) => e.alive)) {
      s.alive = false;
      if (!gone) this.events.push({ t: 'spent', slug: s.id, club: s.club, x: s.x, y: s.y, z: s.z, hit: true });
    }
  }

  /** The shot is over where it is: a blast goes off, anything else is just a ball in a wall. */
  private spend(s: Slug, gone: Set<number> | null): void {
    s.alive = false;
    if (gone) return;
    this.events.push({ t: 'spent', slug: s.id, club: s.club, x: s.x, y: s.y, z: s.z, hit: s.hit });
    if (s.club !== 'blast') return;
    const B = SHOT_TUNING.blast;
    const I = this.info.interior;
    this.blast(s.x, s.y, s.z, B.radius, B.core, 1, undefined, -1, undefined, { depth: 0, inside: s.hit && s.z < I.maxZ && s.z > I.minZ && s.x > I.minX && s.x < I.maxX && s.y < this.info.ridgeY });
    this.dirty = true;
  }

  /** Where a shot would go: the same stepper as the real thing, on a house nothing happens to. */
  predictSlug(swing: Swing): SlugPath {
    const s = this.slugFor(swing);
    const gone = new Set<number>();
    const flight = [s.x, s.y, s.z];
    const inside: number[] = [];
    let at: SlugPath['at'] = null;
    for (let i = 0; i < 900 && s.alive; i++) {
      this.stepSlug(s, 2 * DT, gone);
      if (!s.hit) flight.push(s.x, s.y, s.z);
      else {
        if (!at) flight.push((at = { x: s.x, y: s.y, z: s.z }).x, at.y, at.z);
        if (!s.ends.length) inside.push(s.x, s.y, s.z);
      }
    }
    if (s.ends.length) for (const e of s.ends) inside.push(s.axis === 'x' ? s.x + e.dir * e.at : s.x, s.y, s.axis === 'x' ? s.z : s.z + e.dir * e.at);
    return { flight, at, inside, axis: s.axis };
  }

  /**
   * A ball's step while there is dynamite about: the ordinary step, then the swept test against
   * every stick on its toss. Ball and stick both move during the step, so the test is on the
   * relative motion: the closest the two came anywhere along it, not where they ended up.
   */
  private stepDrive(b: Ball, dt: number): void {
    const x0 = b.x;
    const y0 = b.y;
    const z0 = b.z;
    this.stepBall(b, dt);
    if (b.planeZ === undefined) return;
    if (b.crossX === undefined && z0 > b.planeZ && b.z <= b.planeZ) {
      const k = (z0 - b.planeZ) / Math.max(1e-9, z0 - b.z);
      b.crossX = x0 + (b.x - x0) * k;
      b.crossY = y0 + (b.y - y0) * k;
    }
    if (!b.alive || b.bounces > 0 || b.struck) return;
    for (const s of this.sticks) {
      if (!s.alive || s.driven || s.grounded || s.by === b.id) continue;
      const ax = x0 - s.px;
      const ay = y0 - s.py;
      const az = z0 - s.pz;
      const dx = b.x - s.x - ax;
      const dy = b.y - s.y - ay;
      const dz = b.z - s.z - az;
      const dd = dx * dx + dy * dy + dz * dz;
      const k = dd > 0 ? clamp(-(ax * dx + ay * dy + az * dz) / dd, 0, 1) : 0;
      const dist = Math.hypot(ax + dx * k, ay + dy * k, az + dz * k);
      // Still closing at the end of the step: the true closest approach is in the next one.
      if (k >= 1 || dist > (s.crate ? CRATE_REACH : STICK_REACH)) continue;
      this.strike(b, s, s.px + (s.x - s.px) * k, s.py + (s.y - s.py) * k, s.pz + (s.z - s.pz) * k);
      return;
    }
    // Through the zone and well past it without touching anything: a miss, and where it crossed.
    if (!b.passed && b.crossX !== undefined && b.z < b.planeZ - 0.9) {
      b.passed = true;
      this.events.push({ t: 'pass', ball: b.id, x: b.crossX, y: b.crossY as number, z: b.planeZ });
    }
  }

  /** Ball meets stick: the stick is driven off along the shot the swing made, and the ball is spent. */
  private strike(b: Ball, s: Stick, x: number, y: number, z: number): void {
    const shot = b.shot;
    b.struck = true;
    s.by = b.id;
    s.x = x;
    s.y = y;
    s.z = z;
    const grade: Grade = shot?.grade ?? 'good';
    if (s.crate) s.grade = 'crate';
    else {
      s.grade = grade;
      s.charge = chargeFor(grade, b.power, this.comboMult);
    }
    this.events.push({ t: 'stickHit', stick: s.id, ball: b.id, grade, x, y, z, power: b.power, crate: s.crate });
    b.alive = false;
    this.events.push({ t: 'retire', ball: b.id, reason: 'blast', x, y, z });
    if (!shot) {
      this.setOff(s);
      return;
    }
    s.driven = true;
    s.vx = shot.vx;
    s.vy = shot.vy;
    s.vz = shot.vz;
    s.pen = shot.pen;
    s.flown = 0;
    s.life = shot.life;
  }

  /** Applies damage. Knockable pieces come loose instead of soaking it up. */
  damagePart(p: Part, dmg: number, cause: 'ball' | 'blast' | 'debris', ball: number, x: number, y: number, z: number, src?: Ball): 'none' | 'broke' | 'knocked' {
    if (p.state !== PartState.Intact || !Number.isFinite(p.hp0) && !p.knock) return 'none';
    if (p.knock && dmg < p.hp) {
      if (dmg < 0.05) return 'none';
      this.knockLoose(p, ball, x, y, z, src, cause === 'blast');
      return 'knocked';
    }
    p.hp -= dmg;
    if (p.hp > 0) return 'none';
    this.breakPart(p, cause, ball, x, y, z);
    return 'broke';
  }

  private breakPart(p: Part, cause: 'ball' | 'blast' | 'debris' | 'overload' | 'land', ball: number, x = p.x, y = p.y, z = p.z): void {
    p.state = PartState.Gone;
    p.hp = 0;
    this.pending.delete(p.id);
    this.dirty = true;
    this.events.push({ t: 'break', part: p.id, cause, ball, x, y, z });
    this.wake(p.id);
    this.ignite(p);
    if (p.fault !== undefined && !this.running.has(p.fault)) this.unzip(p);
  }

  /** Crack lines that have started to run. */
  readonly running = new Set<number>();
  /** The bricks on each crack line, worked out once. */
  private faultParts = new Map<number, number[]>();
  private onFault(f: number): number[] {
    let ids = this.faultParts.get(f);
    if (!ids) this.faultParts.set(f, (ids = this.parts.filter((p) => p.fault === f).map((p) => p.id)));
    return ids;
  }

  /** A brick on a crack line went: the crack runs, and the rest of the line goes after it, nearest first. */
  private unzip(p: Part): void {
    const f = p.fault as number;
    this.running.add(f);
    this.events.push({ t: 'fault', fault: f, x: p.x, y: p.y, z: p.z });
    for (const id of this.onFault(f)) {
      const q = this.parts[id] as Part;
      if (q.state !== PartState.Intact) continue;
      const at = this.time + 0.06 + Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) / FAULT_SPEED;
      const was = this.condemned.get(id);
      if (was === undefined || at < was) this.condemned.set(id, at);
    }
  }

  /** A gas bottle that breaks goes off a beat later, so a run of them ripples. */
  private ignite(p: Part): void {
    if (!p.volatile || this.fuses.has(p.id)) return;
    this.fuses.set(p.id, this.time + TANK_FUSE + this.rng.next() * 0.08);
  }

  /** A gas bottle goes off: everything near it takes blast damage, other bottles included. */
  private explode(id: number): void {
    const p = this.parts[id] as Part;
    const d = this.debrisIndex.get(id);
    this.blast(d ? d.x : p.x, d ? d.y : p.y, d ? d.z : p.z, p.volatile ?? 2, 1, TANK_POWER, undefined, id);
    this.dirty = true;
  }

  /** A heavy piece lands: what it lands on, and next to it, takes the shock. */
  private shock(x: number, y: number, z: number, mass: number, speed: number): void {
    const R = clamp(0.5 + mass * 0.05, 0.5, 1.6);
    const dmg = 0.5 * mass * speed * speed * DAMAGE_K * SHOCK_SHARE * this.cascade;
    if (dmg < 0.05) return;
    for (const q of this.query(x - R, y - R, z - R, x + R, y + R, z + R, [])) {
      if (q.soft || !q.solid) continue;
      const bx = partBox(q);
      const dist = Math.hypot(Math.max(bx.minX - x, 0, x - bx.maxX), Math.max(bx.minY - y, 0, y - bx.maxY), Math.max(bx.minZ - z, 0, z - bx.maxZ));
      if (dist > R) continue;
      this.damagePart(q, dmg * (1 - dist / R), 'debris', 0, q.x, q.y, q.z);
    }
  }

  private knockLoose(p: Part, ball: number, x: number, y: number, z: number, src: Ball | undefined, blast: boolean): void {
    this.events.push({ t: 'knock', part: p.id, ball, x, y, z });
    const d = this.release(p);
    if (src) {
      const massK = clamp((src.def.mass * 1.6) / Math.max(0.3, p.weight * 0.25), 0.15, 1.2);
      d.vx += src.vx * 0.55 * massK;
      d.vy += Math.abs(src.vy) * 0.2 * massK + 1.2;
      d.vz += src.vz * 0.55 * massK;
      d.wx += (this.rng.next() - 0.5) * 8;
      d.wz += (this.rng.next() - 0.5) * 8;
    }
    if (blast) this.blastPush(d);
  }

  // ------------------------------------------------------------- structure

  /**
   * Which parts are still held up, and by what load. A part stands if every
   * support group has a standing member, or if it hangs sideways from a
   * standing neighbour within its span. Masonry inherits its supporter's
   * sideways count, which is what makes a hole in a wall arch: bricks over a
   * narrow hole hang from their neighbours; over a wide one they drop.
   */
  solve(releaseFalls: boolean): void {
    this.dirty = false;
    const P = this.parts;
    const N = P.length;
    const INF = STAND_INF;
    const cost = this.standCost();
    const isUp = (i: number): boolean => (P[i] as Part).state === PartState.Intact && (cost[i] as number) <= (P[i] as Part).span;

    const load = this.load;
    this.computeLoads(cost, load);

    // Overloaded parts creak, then give way, worst first.
    const over: Array<[number, number]> = [];
    for (let i = 0; i < N; i++) {
      if (!isUp(i)) continue;
      const p = P[i] as Part;
      const ratio = (load[i] as number) / p.capacity;
      if (ratio > 1) over.push([i, ratio]);
      else this.pending.delete(i);
    }
    over.sort((a, b) => b[1] - a[1]);
    over.forEach(([i, ratio], k) => {
      if (this.pending.has(i)) return;
      if (k > 2) return;
      this.pending.set(i, this.time + clamp(1.3 - 0.5 * (ratio - 1), 0.3, 1.3) + k * 0.15);
      this.events.push({ t: 'creak', part: i });
    });

    if (!releaseFalls) return;
    if (this.panels.length) this.checkBracing();
    const fallen: Part[] = [];
    for (let i = 0; i < N; i++) {
      const p = P[i] as Part;
      if (p.state === PartState.Intact && (cost[i] as number) >= INF) fallen.push(p);
    }
    if (!fallen.length) return;
    let minY = Infinity;
    for (const p of fallen) minY = Math.min(minY, p.y - p.hy);
    let sx = 0;
    let sy = 0;
    let sz = 0;
    let roof = 0;
    let floor = 0;
    for (const p of fallen) {
      this.events.push({ t: 'release', part: p.id });
      const d = this.release(p);
      // Outside walls topple outward, more so higher up.
      if (p.wall && (p.kind === 'brick' || p.kind === 'lintel')) {
        const out = 0.35 + 0.14 * (p.y - minY);
        const nx = p.wall === 'left' ? -1 : p.wall === 'right' ? 1 : 0;
        const nz = p.wall === 'front' ? 1 : p.wall === 'back' ? -1 : 0;
        d.vx += nx * out + (this.rng.next() - 0.5) * 0.3;
        d.vz += nz * out + (this.rng.next() - 0.5) * 0.3;
        d.wx += -nz * (1.2 + this.rng.next());
        d.wz += nx * (1.2 + this.rng.next());
      } else if (p.tags.includes('chimney')) {
        // A cut chimney leans over onto the roof beside it.
        const lean = 0.25 + 0.22 * (p.y - minY);
        d.vx -= lean;
        d.wz += 0.9 + this.rng.next() * 0.6;
      } else {
        d.wx += (this.rng.next() - 0.5) * 1.2;
        d.wz += (this.rng.next() - 0.5) * 1.2;
      }
      if (this.time - this.lastBlast.t < 0.4) this.blastPush(d);
      sx += p.x;
      sy += p.y;
      sz += p.z;
      if (isRoofSection(p)) roof++;
      if (p.kind === 'floor') floor++;
    }
    if (fallen.length >= 8 || roof || floor) {
      const n = fallen.length;
      this.events.push({ t: 'collapse', count: n, x: sx / n, y: sy / n, z: sz / n, roof, floor });
    }
  }

  /** Walls with too little left holding them start to lean: each creaks, and goes over a moment later. */
  private checkBracing(): void {
    let k = 0;
    for (const p of unbraced(this.panels, this.parts, this.info.brace)) {
      if (this.leaning.has(p.id)) continue;
      this.leaning.set(p.id, this.time + LEAN_S + k++ * 0.18);
      const c = this.middle(p);
      this.events.push({ t: 'lean', side: p.side, ...c });
    }
  }

  private middle(p: Panel): { x: number; y: number; z: number } {
    let n = 0;
    let x = 0;
    let y = 0;
    let z = 0;
    for (const i of p.parts) {
      const q = this.parts[i] as Part;
      if (q.state !== PartState.Intact) continue;
      n++;
      x += q.x;
      y += q.y;
      z += q.z;
    }
    return n ? { x: x / n, y: y / n, z: z / n } : { x: 0, y: 0, z: 0 };
  }

  /** The way a wall goes over: outside walls outward, partitions whichever way the house is open, the chimney back over the roof. */
  fallsToward(p: Panel): [number, number] {
    const x = (this.parts[p.parts[0] as number] as Part).x;
    const out: Record<PanelSide, [number, number]> = { front: [0, 1], back: [0, -1], left: [-1, 0], right: [1, 0], inside: [x < 0 ? -1 : 1, 0], chimney: [-1, 0] };
    return out[p.side];
  }

  /** How far over a leaning wall is now (radians), for drawing it. */
  leanOf(id: number): number {
    const at = this.leaning.get(id);
    if (at === undefined) return 0;
    const k = Math.max(0, Math.min(1, 1 - (at - this.time) / LEAN_S));
    return LEAN_RAD * k * k;
  }

  /**
   * A wall goes over: every brick still in it comes loose together, turning about the foot of the
   * wall, so it falls flat like a wall and not like a heap.
   */
  private topple(p: Panel): void {
    const c = this.middle(p);
    const [nx, nz] = this.fallsToward(p);
    let count = 0;
    for (const i of p.parts) {
      const q = this.parts[i] as Part;
      if (q.state !== PartState.Intact) continue;
      const h = Math.max(0, q.y - p.base);
      const d = this.release(q);
      this.events.push({ t: 'release', part: q.id });
      // From where the lean had got to.
      d.x += nx * LEAN_RAD * h;
      d.z += nz * LEAN_RAD * h;
      const v = TOPPLE_SPIN * h + 0.25;
      d.vx += nx * v + (this.rng.next() - 0.5) * 0.25;
      d.vz += nz * v + (this.rng.next() - 0.5) * 0.25;
      d.wx += nz * TOPPLE_SPIN;
      d.wz -= nx * TOPPLE_SPIN;
      count++;
    }
    if (count) this.events.push({ t: 'topple', side: p.side, count, ...c });
  }

  /**
   * Loads: each standing part passes its weight (plus what it carries) to whatever holds it up.
   * Pure: reads the parts and the stand costs, writes only into load.
   */
  private computeLoads(cost: Int32Array, load: Float64Array): void {
    // Same rules and the same order of additions as ever (the forecast golden pins it): which
    // parts are up, and whether each stands on its groups or hangs sideways, are worked out
    // once instead of again for every part that leans on them.
    const P = this.parts;
    const N = P.length;
    const up = this.upScratch.length === N ? this.upScratch : (this.upScratch = new Uint8Array(N));
    const vert = this.vertScratch.length === N ? this.vertScratch : (this.vertScratch = new Uint8Array(N));
    const has = this.hasScratch.length === N ? this.hasScratch : (this.hasScratch = new Uint8Array(N));
    const lat = this.latScratch.length === N ? this.latScratch : (this.latScratch = new Int32Array(N));
    const indeg = this.indegScratch.length === N ? this.indegScratch : (this.indegScratch = new Int32Array(N));
    for (let i = 0; i < N; i++) {
      const p = P[i] as Part;
      up[i] = p.state === PartState.Intact && (cost[i] as number) <= p.span ? 1 : 0;
    }
    indeg.fill(0);
    for (let i = 0; i < N; i++) {
      has[i] = 0;
      if (!up[i]) continue;
      has[i] = 1;
      const p = P[i] as Part;
      const G = p.groups;
      vert[i] = 0;
      lat[i] = -2;
      if (G.length === 0) continue;
      let vertical = true;
      for (let gi = 0; gi < G.length; gi++) {
        const g = G[gi] as number[];
        let n = 0;
        for (let k = 0; k < g.length; k++) if (up[g[k] as number]) n++;
        if (n < Math.max(1, p.need?.[gi] ?? 1)) vertical = false;
      }
      // As it has always been read (an else that pairs with the inner if): a part on its groups
      // waits on every standing member, and on its best sideways neighbour once for each member
      // that is down; a part that only hangs sideways passes its load on to nothing.
      if (!vertical) continue;
      vert[i] = 1;
      for (let gi = 0; gi < G.length; gi++) {
        const g = G[gi] as number[];
        for (let k = 0; k < g.length; k++) {
          const m = g[k] as number;
          if (up[m]) indeg[m] = (indeg[m] as number) + 1;
          else {
            const best = this.bestLateral(p, up, cost, lat, i);
            if (best >= 0) indeg[best] = (indeg[best] as number) + 1;
          }
        }
      }
    }
    load.fill(0);
    const order = this.orderScratch;
    order.length = 0;
    for (let i = 0; i < N; i++) if (has[i] && indeg[i] === 0) order.push(i);
    const release = (m: number): void => {
      indeg[m] = (indeg[m] as number) - 1;
      if (indeg[m] === 0) order.push(m);
    };
    for (let oi = 0; oi < order.length; oi++) {
      const i = order[oi] as number;
      const p = P[i] as Part;
      load[i] = (load[i] as number) + p.weight;
      const G = p.groups;
      if (G.length === 0) continue;
      if (vert[i]) {
        const share = (load[i] as number) / G.length;
        for (let gi = 0; gi < G.length; gi++) {
          const g = G[gi] as number[];
          let n = 0;
          for (let k = 0; k < g.length; k++) if (up[g[k] as number]) n++;
          for (let k = 0; k < g.length; k++) {
            const m = g[k] as number;
            if (up[m]) load[m] = (load[m] as number) + share / n;
          }
        }
        for (let gi = 0; gi < G.length; gi++) {
          const g = G[gi] as number[];
          for (let k = 0; k < g.length; k++) {
            const m = g[k] as number;
            if (up[m]) release(m);
            else {
              const best = lat[i] as number;
              if (best >= 0) release(best);
            }
          }
        }
      }
    }
  }

  /** The standing sideways neighbour with the lowest stand cost (the first one on a tie), -1 if none; kept in lat. */
  private bestLateral(p: Part, up: Uint8Array, cost: Int32Array, lat: Int32Array, i: number): number {
    if ((lat[i] as number) !== -2) return lat[i] as number;
    let best = -1;
    for (const m of p.lateral) if (up[m] && (best < 0 || (cost[m] as number) < (cost[best] as number))) best = m;
    lat[i] = best;
    return best;
  }

  private upScratch = new Uint8Array(0);
  private vertScratch = new Uint8Array(0);
  private hasScratch = new Uint8Array(0);
  private latScratch = new Int32Array(0);
  private indegScratch = new Int32Array(0);
  private orderScratch: number[] = [];

  /**
   * Sideways-hang cost of every part: 0 on the ground, up to its span when it
   * hangs from neighbours, STAND_INF when nothing holds it.
   */
  private standCost(): Int32Array {
    const P = this.parts;
    const N = P.length;
    const INF = STAND_INF;
    const cost = new Int32Array(N).fill(INF);
    for (let i = 0; i < N; i++) {
      const p = P[i] as Part;
      if (p.state === PartState.Intact && p.groups.length === 0) cost[i] = 0;
    }
    const evalCost = (p: Part): number => {
      let cv = INF;
      const G = p.groups;
      if (G.length) {
        cv = 0;
        for (let gi = 0; gi < G.length; gi++) {
          const g = G[gi] as number[];
          const need = p.need?.[gi] ?? 1;
          // Masonry inherits the weakest standing support under it, so an undercut column stays
          // undercut all the way up; everything else only needs its supports to be standing.
          let best = INF;
          let worst = 0;
          let up = 0;
          for (let k = 0; k < g.length; k++) {
            const m = g[k] as number;
            const c = cost[m] as number;
            if ((P[m] as Part).state !== PartState.Intact || c > (P[m] as Part).span) continue;
            up++;
            if (c < best) best = c;
            if (c > worst) worst = c;
          }
          if (best >= INF || up < need) {
            cv = INF;
            break;
          }
          if (p.bond && worst > cv) cv = worst;
        }
      }
      let cl = INF;
      for (const m of p.lateral) {
        const c = cost[m] as number;
        if ((P[m] as Part).state === PartState.Intact && c <= (P[m] as Part).span && c + 1 < cl) cl = c + 1;
      }
      const c = Math.min(cv, cl);
      return c <= p.span ? c : INF;
    };
    // Every rule above is monotone, so sweeping in support order from "nothing stands" settles on
    // the right answer; sideways hangs need a few sweeps to spread along a course. A part is only
    // worked out again once something it reads has changed: its cost could not have moved
    // otherwise, so the sweeps, and the answer, are exactly those of working out every part.
    const { start, deps } = this.dependents();
    const dirty = this.dirtyScratch.length === N ? this.dirtyScratch : (this.dirtyScratch = new Uint8Array(N));
    dirty.fill(1);
    const order = this.supportOrder;
    for (let sweep = 0; sweep < 40; sweep++) {
      let changed = false;
      for (let k = 0; k < order.length; k++) {
        const i = order[k] as number;
        if (!dirty[i]) continue;
        dirty[i] = 0;
        const p = P[i] as Part;
        if (p.state !== PartState.Intact || p.groups.length === 0) continue;
        const c = evalCost(p);
        if (c !== cost[i]) {
          cost[i] = c;
          changed = true;
          for (let d = start[i] as number; d < (start[i + 1] as number); d++) dirty[deps[d] as number] = 1;
        }
      }
      if (!changed) break;
    }
    return cost;
  }

  private dirtyScratch = new Uint8Array(0);
  private dependentsCache: { start: Int32Array; deps: Int32Array } | null = null;

  /** For each part, the parts whose stand cost reads its own (it is in their groups or beside them). Fixed once built. */
  private dependents(): { start: Int32Array; deps: Int32Array } {
    if (this.dependentsCache) return this.dependentsCache;
    const P = this.parts;
    const N = P.length;
    const lists: number[][] = Array.from({ length: N }, () => []);
    for (const p of P) {
      for (const g of p.groups) for (const m of g) lists[m]!.push(p.id);
      for (const m of p.lateral) lists[m]!.push(p.id);
    }
    const start = new Int32Array(N + 1);
    for (let i = 0; i < N; i++) start[i + 1] = (start[i] as number) + lists[i]!.length;
    const deps = new Int32Array(start[N] as number);
    for (let i = 0; i < N; i++) deps.set(lists[i]!, start[i] as number);
    return (this.dependentsCache = { start, deps });
  }

  // ---------------------------------------------------------------- debris

  private release(p: Part): Debris {
    p.state = PartState.Falling;
    this.pending.delete(p.id);
    this.dirty = true;
    this.wake(p.id);
    const half = p.rot / 2;
    const d: Debris = {
      part: p.id,
      x: p.x,
      y: p.y,
      z: p.z,
      vx: 0,
      vy: 0,
      vz: 0,
      qx: Math.sin(half),
      qy: 0,
      qz: 0,
      qw: Math.cos(half),
      wx: 0,
      wy: 0,
      wz: 0,
      mass: Math.max(0.2, p.weight),
      age: 0,
      still: 0,
      ex: p.hx,
      ey: p.hy,
      ez: p.hz,
      restOn: -1,
      asleep: false,
    };
    this.updateExtents(d);
    this.debris.push(d);
    this.debrisIndex.set(p.id, d);
    if (this.activeDebris > MAX_DEBRIS) this.trimDebris();
    return d;
  }

  debrisOf(partId: number): Debris | undefined {
    return this.debrisIndex.get(partId);
  }

  private blastPush(d: Debris): void {
    const B = this.lastBlast;
    const dx = d.x - B.x;
    const dy = d.y - B.y;
    const dz = d.z - B.z;
    const dist = Math.max(0.3, Math.hypot(dx, dy, dz));
    if (dist > B.r * 2.2) return;
    const k = (6 * (1 - dist / (B.r * 2.2))) / dist;
    d.vx += dx * k;
    d.vy += Math.abs(dy) * k + 2;
    d.vz += dz * k;
  }

  /** Too much loose debris: the smallest, oldest pieces crumble to dust. */
  private trimDebris(): void {
    const live = this.debris.filter((d) => !d.asleep).sort((a, b) => a.mass - b.mass || b.age - a.age);
    for (let i = 0; i < live.length - MAX_DEBRIS + 40; i++) {
      const d = live[i] as Debris;
      const p = this.parts[d.part] as Part;
      d.asleep = true;
      p.state = PartState.Gone;
      this.events.push({ t: 'break', part: p.id, cause: 'land', ball: 0, x: d.x, y: d.y, z: d.z });
    }
  }

  private wake(partId: number): void {
    const list = this.resting.get(partId);
    if (!list) return;
    this.resting.delete(partId);
    for (const id of list) {
      const d = this.debrisIndex.get(id);
      const p = this.parts[id] as Part;
      if (d && d.asleep && p.state === PartState.Rubble) {
        d.asleep = false;
        d.still = 0;
        d.restOn = -1;
        p.state = PartState.Falling;
      }
    }
  }

  private updateExtents(d: Debris): void {
    const p = this.parts[d.part] as Part;
    const { qx, qy, qz, qw } = d;
    const m00 = 1 - 2 * (qy * qy + qz * qz);
    const m01 = 2 * (qx * qy - qz * qw);
    const m02 = 2 * (qx * qz + qy * qw);
    const m10 = 2 * (qx * qy + qz * qw);
    const m11 = 1 - 2 * (qx * qx + qz * qz);
    const m12 = 2 * (qy * qz - qx * qw);
    const m20 = 2 * (qx * qz - qy * qw);
    const m21 = 2 * (qy * qz + qx * qw);
    const m22 = 1 - 2 * (qx * qx + qy * qy);
    d.ex = Math.abs(m00) * p.hx + Math.abs(m01) * p.hy + Math.abs(m02) * p.hz;
    d.ey = Math.abs(m10) * p.hx + Math.abs(m11) * p.hy + Math.abs(m12) * p.hz;
    d.ez = Math.abs(m20) * p.hx + Math.abs(m21) * p.hy + Math.abs(m22) * p.hz;
  }

  groundAt(x: number, z: number): number {
    const ix = Math.floor((x - HF_X0) / HF_CELL);
    const iz = Math.floor((z - HF_Z0) / HF_CELL);
    if (ix < 0 || iz < 0 || ix >= HF_NX || iz >= HF_NZ) return 0;
    return this.heights[iz * HF_NX + ix] as number;
  }

  private sleep(d: Debris): void {
    d.asleep = true;
    d.vx = d.vy = d.vz = 0;
    d.wx = d.wy = d.wz = 0;
    const p = this.parts[d.part] as Part;
    // A roof section or floor never comes to rest propped on the walls: debris rests on
    // boxes that do not tilt, so a big tilted panel would hang in the air. It splinters instead.
    if (isPanel(p) && d.restOn >= 0 && p.state !== PartState.Gone) {
      this.shatter(d, p);
      return;
    }
    if (p.state === PartState.Falling) p.state = PartState.Rubble;
    if (d.restOn >= 0) {
      let list = this.resting.get(d.restOn);
      if (!list) this.resting.set(d.restOn, (list = []));
      list.push(d.part);
    } else {
      // Add to the rubble heap under it.
      const top = d.y + d.ey * 0.6;
      for (let x = d.x - d.ex * 0.8; x <= d.x + d.ex * 0.8; x += HF_CELL) {
        for (let z = d.z - d.ez * 0.8; z <= d.z + d.ez * 0.8; z += HF_CELL) {
          const ix = Math.floor((x - HF_X0) / HF_CELL);
          const iz = Math.floor((z - HF_Z0) / HF_CELL);
          if (ix < 0 || iz < 0 || ix >= HF_NX || iz >= HF_NZ) continue;
          const k = iz * HF_NX + ix;
          this.heights[k] = Math.max(this.heights[k] as number, Math.min(top, 3));
        }
      }
    }
  }

  private dtmp: Part[] = [];

  private stepDebris(dt: number): void {
    for (const d of this.debris) {
      if (d.asleep) continue;
      const p = this.parts[d.part] as Part;
      if (p.state === PartState.Gone) {
        d.asleep = true;
        continue;
      }
      d.age += dt;
      d.vy -= GRAVITY * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      // Integrate spin.
      const { wx, wy, wz } = d;
      let { qx, qy, qz, qw } = d;
      const hx = 0.5 * dt;
      const nqx = qx + hx * (wx * qw + wy * qz - wz * qy);
      const nqy = qy + hx * (wy * qw + wz * qx - wx * qz);
      const nqz = qz + hx * (wz * qw + wx * qy - wy * qx);
      const nqw = qw + hx * (-wx * qx - wy * qy - wz * qz);
      const ql = Math.hypot(nqx, nqy, nqz, nqw) || 1;
      qx = nqx / ql;
      qy = nqy / ql;
      qz = nqz / ql;
      qw = nqw / ql;
      d.qx = qx;
      d.qy = qy;
      d.qz = qz;
      d.qw = qw;
      this.updateExtents(d);
      let resting = false;
      // Ground and rubble.
      const g = this.groundAt(d.x, d.z);
      if (d.y - d.ey < g) {
        d.y = g + d.ey;
        if (d.vy < 0) {
          const imp = -d.vy;
          d.vy = imp > 2 ? imp * 0.18 : 0;
          d.vx *= 0.55;
          d.vz *= 0.55;
          d.wx *= 0.55;
          d.wy *= 0.55;
          d.wz *= 0.55;
          if (imp > 1.6) this.landed(d, p, imp);
          if (gone(p)) continue;
        }
        resting = true;
        d.restOn = -1;
      }
      // Standing parts.
      const list = this.query(d.x - d.ex, d.y - d.ey, d.z - d.ez, d.x + d.ex, d.y + d.ey, d.z + d.ez, this.dtmp);
      for (const q of list) {
        if (q.id === d.part || q.soft) continue;
        const b = partBox(q);
        const ox = Math.min(d.x + d.ex, b.maxX) - Math.max(d.x - d.ex, b.minX);
        const oy = Math.min(d.y + d.ey, b.maxY) - Math.max(d.y - d.ey, b.minY);
        const oz = Math.min(d.z + d.ez, b.maxZ) - Math.max(d.z - d.ez, b.minZ);
        if (ox <= 0 || oy <= 0 || oz <= 0) continue;
        if (q.rot !== 0 && !q.solid) continue;
        let rel = 0;
        if (oy <= ox && oy <= oz) {
          if (d.y > (b.minY + b.maxY) / 2) {
            d.y += oy;
            rel = Math.max(0, -d.vy);
            d.vy = rel > 2 ? rel * 0.15 : 0;
            d.vx *= 0.6;
            d.vz *= 0.6;
            d.wx *= 0.6;
            d.wz *= 0.6;
            resting = true;
            d.restOn = q.id;
          } else {
            d.y -= oy;
            rel = Math.max(0, d.vy);
            d.vy = -rel * 0.2;
          }
        } else if (ox <= oz) {
          const s = d.x > (b.minX + b.maxX) / 2 ? 1 : -1;
          d.x += s * ox;
          rel = Math.max(0, -s * d.vx);
          d.vx = s * rel * 0.2;
        } else {
          const s = d.z > (b.minZ + b.maxZ) / 2 ? 1 : -1;
          d.z += s * oz;
          rel = Math.max(0, -s * d.vz);
          d.vz = s * rel * 0.2;
        }
        if (rel > 2.4) {
          const dmg = 0.5 * d.mass * rel * rel * DAMAGE_K * DEBRIS_DAMAGE * this.cascade;
          if (dmg > 0.06) this.damagePart(q, dmg, 'debris', 0, d.x, d.y - d.ey, d.z);
          if (rel > 1.6 && q.state !== PartState.Intact) continue;
          if (rel > 3) this.landed(d, p, rel);
          if (gone(p)) break;
        }
      }
      if (gone(p)) continue;
      const sp = Math.hypot(d.vx, d.vy, d.vz);
      const spin = Math.hypot(d.wx, d.wy, d.wz);
      if (resting) {
        d.wx *= 0.9;
        d.wy *= 0.9;
        d.wz *= 0.9;
      }
      d.still = resting && sp < 0.4 && spin < 1.2 ? d.still + dt : 0;
      const bd = this.info.bounds;
      if (d.still > 0.25 || d.age > 7 || d.y < -2 || d.x < bd.minX - 4 || d.x > bd.maxX + 4) this.sleep(d);
    }
  }

  /** A falling piece hits something hard: fragile things and bricks dropped from height break. */
  private landed(d: Debris, p: Part, speed: number): void {
    this.events.push({ t: 'land', part: p.id, speed, x: d.x, y: d.y - d.ey, z: d.z });
    if (this.cascade > 1 && d.mass >= SHOCK_MASS && speed > 3) this.shock(d.x, d.y - d.ey, d.z, d.mass, speed);
    if (p.volatile && speed > 2.5) {
      p.state = PartState.Gone;
      d.asleep = true;
      this.events.push({ t: 'break', part: p.id, cause: 'land', ball: 0, x: d.x, y: d.y, z: d.z });
      this.wake(p.id);
      this.ignite(p);
      return;
    }
    if (isPanel(p) && speed > PANEL_BREAK) {
      this.shatter(d, p);
      return;
    }
    const brittle = p.fragile ? 3.2 : p.kind === 'tile' || p.kind === 'glass' ? 2.5 : p.kind === 'brick' || p.kind === 'partition' ? 7.5 : Infinity;
    if (speed > brittle && (p.fragile || p.kind === 'glass' || p.kind === 'tile' || this.rng.next() < 0.5)) {
      p.state = PartState.Gone;
      d.asleep = true;
      this.events.push({ t: 'break', part: p.id, cause: 'land', ball: 0, x: d.x, y: d.y, z: d.z });
      this.wake(p.id);
    }
  }

  // ------------------------------------------------------------ weak points

  /**
   * How many standing house parts would lose their support if these parts
   * went, without changing anything. Used to point out weak points.
   */
  fallIfRemoved(ids: number[]): { count: number; weight: number } {
    const f = this.projectLoss(ids, 0);
    return { count: f.count, weight: f.weight };
  }

  /**
   * What losing these parts would bring down, read from the structure alone and
   * leaving the world exactly as it was. First everything left with nothing
   * under it; then, for up to `rounds` rounds, whatever the load that moves
   * onto the parts still standing pushes past what they can carry, and what
   * rests on those. Falling debris and gas bottles are not counted, so this is
   * a floor on what a shot does, not a forecast (see forecast).
   */
  projectLoss(ids: number[], rounds = 3): Projection {
    return drain(this.projectSteps(ids, rounds, false, false));
  }

  /**
   * The prediction Inspect and the caddie share: what knocking out these parts
   * is likely to bring down. Read from the structure by rule, never by running
   * the shot: parts left with nothing under them, parts the load moving onto
   * them overloads (until nothing more gives), and gas bottles. A bottle goes
   * off when it is knocked out, loses what it stands on, or has masonry from
   * well above it falling onto it; its blast takes what it would break, and
   * that can set off the next. Where loose debris bounces, what a ball does
   * after its first hit and anything off the house's own frame are not
   * counted, so it is a likely outcome, not a promise. What only goes once a
   * bottle does is kept apart (Projection.chained): it is the less certain part.
   * Remembered until the house changes, so asking again is free.
   */
  forecast(ids: number[]): Projection {
    const hit = this.cachedForecast(ids);
    if (hit) return hit;
    return this.keepForecast(ids, drain(this.projectSteps(ids, 12, true, false)));
  }

  /**
   * forecast in small steps, for the play screen to spread over frames: it
   * yields after each pass of the solvers, with the house put back exactly as
   * it was each time, and gives the same answer as forecast. If the house
   * changes while it waits, it starts again on the new one.
   */
  *forecastSteps(ids: number[]): Generator<void, Projection, void> {
    const hit = this.cachedForecast(ids);
    if (hit) return hit;
    const f = yield* this.projectSteps(ids, 12, true, true);
    return this.keepForecast(ids, f);
  }

  /**
   * forecastSteps without the one guess in the gas chain: a bottle set off by
   * masonry falling on it. Everything else is kept (what the structure drops, a
   * bottle the ball or the collapse takes, and every blast from those). Measured
   * against what falls, the blasts are right nearly every time and the falling
   * masonry about half the time, so between two spots the forecast rates the
   * same, this is the one to trust (the caddie's tie-break), and what Inspect
   * leans on to say when the gas only goes if falling bricks set it off.
   * Remembered like forecast, until the house changes.
   */
  *forecastWithoutMasonrySteps(ids: number[]): Generator<void, Projection, void> {
    const key = `m${ids.join()}`;
    const hit = this.remembered().get(key);
    if (hit) return hit;
    return this.keep(key, yield* this.projectSteps(ids, 12, true, true, false));
  }

  /** The forecast already worked out for these parts on the house as it stands, if any. */
  cachedForecast(ids: number[]): Projection | undefined {
    return this.remembered().get(ids.join());
  }

  /** The forecasts worked out on the house as it stands: emptied whenever it changes. */
  private remembered(): Map<string, Projection> {
    const rev = this.structureRevision();
    if (rev !== this.forecastRev) {
      this.forecastRev = rev;
      this.forecasts.clear();
    }
    return this.forecasts;
  }

  private keepForecast(ids: number[], f: Projection): Projection {
    return this.keep(ids.join(), f);
  }

  private keep(key: string, f: Projection): Projection {
    if (this.forecasts.size >= 512) this.forecasts.clear();
    this.forecasts.set(key, f);
    return f;
  }

  private forecasts = new Map<string, Projection>();
  private forecastRev = -1;

  /**
   * A number that changes whenever anything a forecast reads changes, and only
   * then. A forecast reads, per part, whether it stands and, if it does, the hp it
   * has left (masonry landing on a bottle, a blast); everything else it reads
   * (supports, span, capacity, weight, where a part is, the house's cascade) is
   * fixed once the house is built. So each part's reading is kept (its hp, or
   * -Infinity once it no longer stands) and compared exactly, part by part: two
   * houses that differ anywhere never share a number, whatever their totals.
   * No allocation after the first call.
   */
  structureRevision(): number {
    const P = this.parts;
    const N = P.length;
    if (this.structSnap.length !== N) {
      this.structSnap = new Float64Array(N).fill(Number.NaN);
    }
    const snap = this.structSnap;
    let changed = false;
    for (let i = 0; i < N; i++) {
      const p = P[i] as Part;
      const v = p.state === PartState.Intact ? p.hp : Number.NEGATIVE_INFINITY;
      if (!Object.is(v, snap[i])) {
        snap[i] = v;
        changed = true;
      }
    }
    if (changed) this.structRev++;
    return this.structRev;
  }

  private structSnap = new Float64Array(0);
  private structRev = 0;

  private *projectSteps(ids: number[], rounds: number, gas: boolean, resumable: boolean, masonry = true): Generator<void, Projection, void> {
    const P = this.parts;
    const key = resumable ? this.structureRevision() : -1;
    const touched: number[] = [];
    const taken = new Set<number>();
    const take = (i: number, broke = false): void => {
      const p = P[i] as Part;
      if (p.state !== PartState.Intact) return;
      touched.push(i);
      taken.add(i);
      p.state = PartState.Gone;
      // Break a brick on a crack line and the rest of the line follows.
      if (broke && p.fault !== undefined) for (const q of this.onFault(p.fault)) take(q, true);
    };
    // Between steps the house is left exactly as it was, so the rest of the frame (and drawing it) sees the real one.
    const pause = function* (this: World): Generator<void, boolean, void> {
      for (const i of touched) (P[i] as Part).state = PartState.Intact;
      yield;
      if (this.structureRevision() !== key) return false;
      for (const i of touched) (P[i] as Part).state = PartState.Gone;
      return true;
    }.bind(this);
    const removed = new Set(ids.filter((i) => P[i]?.state === PartState.Intact));
    for (const id of ids) take(id, true);
    const load = new Float64Array(P.length);
    const blown = new Set<number>();
    const bottles = gas ? P.filter((p) => p.volatile) : [];
    let structural = -1;
    for (let pass = 0; ; pass++) {
      for (let r = 0; ; r++) {
        const cost = this.standCost();
        for (let i = 0; i < P.length; i++) if ((P[i] as Part).state === PartState.Intact && (cost[i] as number) >= STAND_INF) take(i);
        if (r >= rounds) break;
        if (resumable && !(yield* pause())) return yield* this.projectSteps(ids, rounds, gas, resumable, masonry);
        // What just went had nothing under it, so it held nothing up: the costs still hold.
        this.computeLoads(cost, load);
        let over = false;
        for (let i = 0; i < P.length; i++) {
          const p = P[i] as Part;
          if (p.state === PartState.Intact && (load[i] as number) > p.capacity) {
            take(i, true);
            over = true;
          }
        }
        // And the walls that go over once too little is left holding them (the same rule as the real thing).
        if (gas && this.panels.length) for (const w of unbraced(this.panels, P, this.info.brace)) {
          for (const i of w.parts) take(i);
          over = true;
        }
        if (resumable && !(yield* pause())) return yield* this.projectSteps(ids, rounds, gas, resumable, masonry);
        if (!over) break;
      }
      // Everything so far went from the structure alone; from here on, only because a bottle went.
      if (structural < 0) structural = touched.length;
      if (!gas || pass > 8) break;
      const before = touched.length;
      // Bottles hit by falling masonry: a piece from high enough above lands on it hard
      // enough to break it (the debris damage rule, at the speed of the drop).
      if (masonry) for (const b of bottles) {
        if (b.state !== PartState.Intact) continue;
        for (let k = 0; k < touched.length; k++) {
          const a = P[touched[k] as number] as Part;
          if (!a.house || !a.solid || removed.has(a.id)) continue;
          const drop = a.y - a.hy - (b.y + b.hy);
          if (drop < 0.5) continue;
          // Outside walls topple outward as they go (see solve): find roughly where this lands.
          const t = Math.sqrt((2 * drop) / GRAVITY);
          const out = a.wall && (a.kind === 'brick' || a.kind === 'lintel') ? 0.35 * t + 0.07 * t * (a.y - this.info.bounds.minY) : 0;
          const lx = a.x + (a.wall === 'left' ? -out : a.wall === 'right' ? out : 0);
          const lz = a.z + (a.wall === 'front' ? out : a.wall === 'back' ? -out : 0);
          if (Math.abs(lx - b.x) > a.hx + b.hx || Math.abs(lz - b.z) > a.hz + b.hz) continue;
          const dmg = 0.5 * Math.max(0.2, a.weight) * 2 * GRAVITY * drop * DAMAGE_K * DEBRIS_DAMAGE * this.cascade;
          if (dmg >= b.hp) {
            take(b.id);
            break;
          }
        }
      }
      // Bottles that went (knocked out, fallen or hit) go off; a blast can set off the next.
      for (let more = true; more; ) {
        more = false;
        for (const b of bottles) {
          if (b.state === PartState.Intact || blown.has(b.id) || !taken.has(b.id)) continue;
          blown.add(b.id);
          more = true;
          const R = b.volatile as number;
          for (const q of this.query(b.x - R, b.y - R, b.z - R, b.x + R, b.y + R, b.z + R, [])) {
            if (q.soft || q.state !== PartState.Intact || !Number.isFinite(q.hp)) continue;
            const bx = partBox(q);
            const dist = Math.hypot(Math.max(bx.minX - b.x, 0, b.x - bx.maxX), Math.max(bx.minY - b.y, 0, b.y - bx.maxY), Math.max(bx.minZ - b.z, 0, b.z - bx.maxZ));
            if (dist > R) continue;
            const f = 1 - dist / R;
            if ((5.5 * f * f + 0.4 * f) * TANK_POWER >= q.hp) take(q.id, true);
          }
        }
      }
      // Only a blast changes the structure from here: without one, it has settled.
      if (touched.length === before) break;
    }
    const out: Projection = { count: 0, weight: 0, roof: 0, roofSupport: 0, parts: [], chained: [], roofChained: 0 };
    const roofSupport = this.roofSupportIds();
    for (let k = 0; k < touched.length; k++) {
      const i = touched[k] as number;
      const p = P[i] as Part;
      p.state = PartState.Intact;
      if (removed.has(i)) continue;
      out.parts.push(i);
      if (k >= structural) {
        out.chained.push(i);
        if (isRoofSection(p)) out.roofChained++;
      }
      if (isRoofSection(p)) out.roof++;
      if (roofSupport.has(i)) out.roofSupport++;
      if (!p.house) continue;
      out.count++;
      out.weight += scoreWeight(p);
    }
    for (const i of removed) if (roofSupport.has(i)) out.roofSupport++;
    return out;
  }

  /** Parts a roof section or the ridge rests on: the top course of the walls and the gable tops. */
  private roofSupportIds(): Set<number> {
    if (this.roofSupportCache) return this.roofSupportCache;
    const out = new Set<number>();
    for (const p of this.parts) if (isRoofSection(p) || p.kind === 'ridge') for (const g of p.groups) for (const m of g) if (!isRoofSection(this.parts[m] as Part) && (this.parts[m] as Part).kind !== 'ridge') out.add(m);
    return (this.roofSupportCache = out);
  }

  private roofSupportCache: Set<number> | null = null;

  /**
   * The standing pieces a ball's punch takes out around a part: the part alone
   * without punch, the patch of wall around it with (the campaign).
   */
  punchPatch(id: number): number[] {
    const p = this.parts[id];
    if (!p) return [];
    const r = this.punch > 1 ? PUNCH_REACH * this.punch * 0.55 : 0;
    if (!r) return [id];
    const near = this.query(p.x - r, p.y - r, p.z - r, p.x + r, p.y + r, p.z + r, []);
    return near.filter((q) => q.state === PartState.Intact && q.solid && Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z) < r).map((q) => q.id);
  }

  /**
   * What a ball arriving at this contact with this velocity knocks out, without
   * changing anything: the part it hits if the blow beats what it has left and,
   * with punch, each piece around it whose share of the blow does. The rule
   * resolveHit applies, seam splits aside. A glancing blow takes little.
   */
  impactPatch(c: Contact, vx: number, vy: number, vz: number, def: BallDef, damage = 1): number[] {
    const vn = -(vx * c.nx + vy * c.ny + vz * c.nz);
    if (vn <= 1.5) return [];
    const raw = 0.5 * def.mass * vn * vn * DAMAGE_K * def.damage * damage;
    const p = c.part;
    const out: number[] = [];
    if (p.state === PartState.Intact && Number.isFinite(p.hp) && p.hp <= raw) out.push(p.id);
    if (this.punch > 1) {
      const r = PUNCH_REACH * this.punch;
      for (const q of this.query(c.px - r, c.py - r, c.pz - r, c.px + r, c.py + r, c.pz + r, [])) {
        if (q === p || q.state !== PartState.Intact || !q.solid || !Number.isFinite(q.hp)) continue;
        const d = Math.hypot(q.x - c.px, q.y - c.py, q.z - c.pz);
        if (d < r && raw * (1 - d / r) * 1.1 >= q.hp) out.push(q.id);
      }
    }
    return out;
  }

  /**
   * Standing parts whose loss would do the most for the roof: supports, chimney
   * footings, the bricks at the edge of holes and (with punch) the walls the tee
   * sees, each judged by forecast on the patch a ball knocks out there.
   * Ranked by roof sections taken, then by how much of what the roof rests on
   * goes, then by weight.
   */
  weakPoints(max = 3, minFall = 6, minWeight = 4): WeakPoint[] {
    const job = this.weakPointsSteps(max, minFall, minWeight);
    for (;;) {
      const r = job.next();
      if (r.done) return r.value;
    }
  }

  /**
   * weakPoints, one candidate per step, so the play screen can spread the search
   * over several frames instead of stalling the aim. The house must not change
   * between steps (each step leaves it exactly as it found it).
   */
  *weakPointsSteps(max = 3, minFall = 6, minWeight = 4): Generator<void, WeakPoint[], void> {
    const P = this.parts;
    const cands: Part[] = [];
    const seen = new Set<number>();
    const add = (p: Part): void => {
      if (seen.has(p.id) || p.state !== PartState.Intact || !p.solid || !Number.isFinite(p.hp0)) return;
      seen.add(p.id);
      cands.push(p);
    };
    for (const p of P) if (p.house && (p.kind === 'column' || p.kind === 'lintel' || (p.kind === 'beam' && p.tags.includes('support')))) add(p);
    const chimney = P.filter((p) => p.tags.includes('chimney') && p.kind === 'brick' && p.state === PartState.Intact).sort((a, b) => a.y - b.y);
    for (const p of chimney.slice(0, 2)) add(p);
    // Bricks beside a hole: the next ones to knock out to widen it.
    let edge = 0;
    for (const p of P) {
      if (edge >= 36) break;
      if (p.state !== PartState.Intact || p.kind !== 'brick' || !p.wall) continue;
      if (p.lateral.some((q) => (P[q] as Part).state !== PartState.Intact) || p.groups.some((g) => g.some((q) => (P[q] as Part).state !== PartState.Intact))) {
        add(p);
        edge++;
      }
    }
    // With punch on (the campaign) a ball takes a patch of wall, not one brick, so a plain
    // stretch of wall can be the spot that matters: sample the walls the tee can see, and
    // judge every candidate by the patch a ball would take out around it.
    if (this.punch > 1) {
      // The front wall, and the front half of the side walls: what a shot from the tee reaches.
      const midZ = (this.info.interior.minZ + this.info.interior.maxZ) / 2;
      let k = 0;
      for (const p of P) {
        if (p.state !== PartState.Intact || p.kind !== 'brick' || !p.house) continue;
        if (!(p.wall === 'front' || ((p.wall === 'left' || p.wall === 'right') && p.z > midZ))) continue;
        if (k++ % 7 === 0) add(p);
      }
    }
    // Where walls hold each other up (golf holes), what sets one going counts too: the bottles, and a few places along each crack.
    if (this.panels.length) {
      for (const p of P) if (p.volatile && p.state === PartState.Intact) add(p);
      this.info.faults.forEach((_, f) => {
        const line = this.onFault(f).map((id) => P[id] as Part).filter((p) => p.state === PartState.Intact).sort((a, b) => a.y - b.y);
        for (const k of [0.15, 0.5, 0.85]) if (line.length) add(line[Math.floor((line.length - 1) * k)] as Part);
      });
    }
    const around = (p: Part): number[] => this.punchPatch(p.id);
    const out: Array<WeakPoint & { weight: number; roofSupport: number }> = [];
    for (const p of cands) {
      const f = yield* this.forecastSteps(around(p));
      // The roof is the job: anything that takes roof, or what the roof stands on, counts.
      // Otherwise many pieces, or a few heavy ones (a porch roof, a floor).
      if (f.roof > 0 || f.roofSupport > 0 || f.count >= minFall || f.weight >= minWeight) out.push({ part: p.id, count: f.count, roof: f.roof, weight: f.weight, roofSupport: f.roofSupport });
      yield;
    }
    // Roof sections first, then how much of what holds the roof goes, then sheer weight.
    // On a golf hole the whole house is the job: weight alone.
    if (this.panels.length) out.sort((a, b) => b.weight - a.weight || a.part - b.part);
    else out.sort((a, b) => b.roof - a.roof || b.roofSupport - a.roofSupport || b.weight - a.weight || a.part - b.part);
    return out.slice(0, max).map(({ part, count, roof }) => ({ part, count, roof }));
  }

  /** A falling piece breaks up where it is. */
  private shatter(d: Debris, p: Part): void {
    p.state = PartState.Gone;
    d.asleep = true;
    this.events.push({ t: 'break', part: p.id, cause: 'land', ball: 0, x: d.x, y: d.y, z: d.z });
    this.wake(p.id);
  }

  // ---------------------------------------------------------- measurement

  /** Share of the house (by weight) that has broken or fallen, 0..1. */
  destruction(): number {
    let lost = 0;
    for (const p of this.parts) if (p.house && p.state !== PartState.Intact) lost += scoreWeight(p);
    return this.houseWeight > 0 ? lost / this.houseWeight : 0;
  }

  /**
   * Share of the structure (walls, floors, partitions, roof, chimney; by weight) still standing,
   * 1..0. The footing the house stands on, the furniture and the window fittings are not structure.
   * This is what a golf hole is played on.
   */
  standing(): number {
    let up = 0;
    let all = 0;
    for (const p of this.parts) {
      if (!isStructure(p)) continue;
      const w = scoreWeight(p);
      all += w;
      if (p.state === PartState.Intact) up += w;
    }
    return all > 0 ? up / all : 0;
  }

  /**
   * Share of the house (by weight) knocked down or knocked about, 0..1: a piece that has gone
   * counts whole, a standing one counts for the share of its strength it has lost. So a blast that
   * cracks a wall without bringing it down still moves the needle (Dynamite Golf's job bar).
   */
  demolition(): number {
    let lost = 0;
    for (const p of this.parts) {
      if (!p.house) continue;
      if (p.state !== PartState.Intact) lost += scoreWeight(p);
      else if (Number.isFinite(p.hp0) && p.hp0 > 0) lost += scoreWeight(p) * clamp(1 - p.hp / p.hp0, 0, 1) * CHIP_SHARE;
    }
    return this.houseWeight > 0 ? lost / this.houseWeight : 0;
  }

  /** Roof sections (the decks the tiles sit on) no longer up, out of all of them. The porch roof is not one. */
  roofSections(): { down: number; total: number } {
    let total = 0;
    let down = 0;
    for (const p of this.parts) {
      if (!isRoofSection(p)) continue;
      total++;
      if (p.state !== PartState.Intact) down++;
    }
    return { down, total };
  }

  /** Share of the roof sections no longer up, 0..1. */
  roofDown(): number {
    const { down, total } = this.roofSections();
    return total ? down / total : 0;
  }

  /**
   * How much each standing roof section has left to lose: the share of the
   * wall top under it that can still go before it drops (0 = it is down to the
   * last of what it needs).
   */
  roofMargins(): Array<{ part: number; margin: number }> {
    const P = this.parts;
    const out: Array<{ part: number; margin: number }> = [];
    for (const p of P) {
      if (!isRoofSection(p) || p.state !== PartState.Intact) continue;
      const wall = p.groups[0] ?? [];
      const need = p.need?.[0] ?? 1;
      const up = wall.filter((m) => (P[m] as Part).state === PartState.Intact).length;
      out.push({ part: p.id, margin: wall.length > need ? clamp((up - need) / (wall.length - need), 0, 1) : 1 });
    }
    return out;
  }

  /** A box that holds every part still standing and every piece of rubble. */
  extent(): Box {
    const b: Box = { minX: Infinity, minY: 0, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
    for (const p of this.parts) {
      if (!p.house || p.state === PartState.Gone) continue;
      const d = this.debrisIndex.get(p.id);
      const x = d ? d.x : p.x;
      const y = d ? d.y : p.y;
      const z = d ? d.z : p.z;
      b.minX = Math.min(b.minX, x);
      b.maxX = Math.max(b.maxX, x);
      b.maxY = Math.max(b.maxY, y);
      b.minZ = Math.min(b.minZ, z);
      b.maxZ = Math.max(b.maxZ, z);
    }
    return b;
  }
}

/** Weight used for the destruction percentage: real weight, but light glass and tiles still count. */
export function scoreWeight(p: Part): number {
  return Math.max(0.4, Math.min(p.weight, 30));
}

/** Orders parts by how many supports deep they sit (ground first). Sideways-only parts sit with their neighbours. */
function supportOrder(parts: Part[]): number[] {
  const depth = new Int32Array(parts.length).fill(-1);
  const visit = (i: number, guard: number): number => {
    const d = depth[i] as number;
    if (d >= 0) return d;
    const p = parts[i] as Part;
    let best = 0;
    if (guard < 200) for (const g of p.groups) for (const m of g) best = Math.max(best, visit(m, guard + 1) + 1);
    depth[i] = best;
    return best;
  };
  for (let i = 0; i < parts.length; i++) visit(i, 0);
  for (let pass = 0; pass < 3; pass++) {
    for (const p of parts) {
      if (p.groups.length && p.groups.every((g) => g.length === 0)) for (const m of p.lateral) depth[p.id] = Math.max(depth[p.id] as number, depth[m] as number);
    }
  }
  return parts.map((p) => p.id).sort((a, b) => (depth[a] as number) - (depth[b] as number) || a - b);
}

const STAND_INF = 1 << 20;

/** Runs a stepped job to its end. */
export function drain<T>(job: Generator<void, T, void>): T {
  for (;;) {
    const r = job.next();
    if (r.done) return r.value;
  }
}
/** A ball's punch reaches this far (m) per unit of the house's punch. */
const PUNCH_REACH = 0.46;
/** Seconds a wall leans before it goes over. */
const LEAN_S = 0.55;
/** How long the front door stands there on its own after the house has gone (s), and how fast it goes over (rad/s). */
const DOOR_WAITS = 1.1;
const DOOR_SPIN = 1.5;
/** How far over it leans by then (rad). */
const LEAN_RAD = 0.075;
/** How fast it is turning when it goes (rad/s). */
const TOPPLE_SPIN = 1.1;
/** How fast a crack runs up a wall once it has started (m/s). */
const FAULT_SPEED = 14;
/** Seconds between a gas bottle breaking and going off. */
const TANK_FUSE = 0.16;
/** Gas bottle blast strength against the Charge ball's (1). */
const TANK_POWER = 1.25;
/** A stick's blast takes the glass out this much further than its damage reaches. */
const GLASS_BEYOND = 1.25;
const TILES_BEYOND = 1.5;
/** A driven stick's hole: what it meets this close to where it last punched through is the same wall. */
const SAME_HOLE = 0.6;
/** A stick left lying on the lawn is spent this long after it came down (s). */
const BURN_OUT = 1.6;
/** A standing piece's lost strength counts this much of its weight toward demolition(): cracked is not gone. */
const CHIP_SHARE = 0.6;
/** Falling pieces this heavy send a landing shock into what is around them (cascade houses only). */
const SHOCK_MASS = 2.5;
/** Share of the landing energy passed on as shock. */
const SHOCK_SHARE = 0.2;
/** Landing speed (m/s) that splinters a roof section or floor. */
const PANEL_BREAK = 3;
/** A section of the main roof: one of the decks the tiles sit on (not the porch roof). */
export const isRoofSection = (p: Part): boolean => p.kind === 'deck' && p.tags.includes('roof');
const STRUCTURE = new Set<Part['kind']>(['brick', 'lintel', 'partition', 'floor', 'stair', 'column', 'beam', 'ridge', 'deck', 'tile']);
/** A piece of the building itself: what has to come down for the house to be down. */
export const isStructure = (p: Part): boolean => p.house && STRUCTURE.has(p.kind);
/** Big flat pieces: roof sections, the porch roof and floors. */
const isPanel = (p: Part): boolean => p.kind === 'deck' || p.kind === 'floor';


/** Fresh read of a part's state (calls in between can change it). */
const gone = (p: Part): boolean => p.state === PartState.Gone;

const HF_CELL = 0.3;
const HF_X0 = -20;
const HF_Z0 = -18;
const HF_NX = Math.ceil(40 / HF_CELL);
const HF_NZ = Math.ceil(50 / HF_CELL);

/** The face of a box a point is nearest to (inside) or furthest beyond (outside). */
function sideOf(b: Box, x: number, y: number, z: number): string {
  const d: Array<[string, number]> = [
    ['left', x - b.minX],
    ['right', b.maxX - x],
    ['bottom', y - b.minY],
    ['top', b.maxY - y],
    ['back', z - b.minZ],
    ['front', b.maxZ - z],
  ];
  d.sort((p, q) => p[1] - q[1]);
  return (d[0] as [string, number])[0];
}

function insideEllipsoid(p: Part, x: number, y: number, z: number): boolean {
  const dx = (x - p.x) / p.hx;
  const dy = (y - p.y) / p.hy;
  const dz = (z - p.z) / p.hz;
  return dx * dx + dy * dy + dz * dz <= 1;
}

/** Sphere against a box tilted about x. Returns the contact with an outward normal, or null. */
export function sphereBox(p: Part, x: number, y: number, z: number, r: number): Contact | null {
  const c = Math.cos(p.rot);
  const s = Math.sin(p.rot);
  const dx = x - p.x;
  const wy = y - p.y;
  const wz = z - p.z;
  // World to local (inverse of the tilt).
  const ly = wy * c + wz * s;
  const lz = -wy * s + wz * c;
  const qx = clamp(dx, -p.hx, p.hx);
  const qy = clamp(ly, -p.hy, p.hy);
  const qz = clamp(lz, -p.hz, p.hz);
  let nx = dx - qx;
  let ny = ly - qy;
  let nz = lz - qz;
  const d2 = nx * nx + ny * ny + nz * nz;
  if (d2 > r * r) return null;
  let depth: number;
  if (d2 > 1e-12) {
    const d = Math.sqrt(d2);
    nx /= d;
    ny /= d;
    nz /= d;
    depth = r - d;
  } else {
    // Centre inside the box: push out through the nearest face.
    const px = p.hx - Math.abs(dx);
    const py = p.hy - Math.abs(ly);
    const pz = p.hz - Math.abs(lz);
    nx = ny = nz = 0;
    if (px <= py && px <= pz) {
      nx = dx >= 0 ? 1 : -1;
      depth = px + r;
    } else if (py <= pz) {
      ny = ly >= 0 ? 1 : -1;
      depth = py + r;
    } else {
      nz = lz >= 0 ? 1 : -1;
      depth = pz + r;
    }
  }
  // Local to world.
  const wny = ny * c - nz * s;
  const wnz = ny * s + nz * c;
  const cpy = qy * c - qz * s;
  const cpz = qy * s + qz * c;
  return { part: p, nx, ny: wny, nz: wnz, depth, px: p.x + qx, py: p.y + cpy, pz: p.z + cpz };
}
