import { ESCALATE_AFTER, caddieArea, lean, pointLit, surest, type CaddieArea, type CaddieMode } from '../../src/golf/game/caddie';
import * as THREE from 'three';
import { inspectShot, pickTarget, reachableWeakPoints, shotAt, type CaddieSpot } from '../../src/golf/game/solve';
import { aimPose } from '../../src/golf/render/pose';
import { predict } from '../../src/golf/sim/aim';
import { BALLS } from '../../src/golf/sim/balls';
import { PartState } from '../../src/golf/sim/parts';
import type { HouseDef } from '../../src/golf/game/houses';
import type { Session } from '../../src/golf/sim/session';

// The bot players `pnpm compare` and `pnpm judge-study` share, so both play the same players on the same seeds.

/** Roof sections down, and all of them. */
export const sections = (s: Session): [number, number] => {
  let all = 0;
  let down = 0;
  for (const p of s.world.parts) if (p.kind === 'deck' && p.tags.includes('roof')) { all++; if (p.state !== PartState.Intact) down++; }
  return [down, all];
};
export const settle = (s: Session): void => { for (let i = 0; i < 8000 && s.phase !== 'aim'; i++) s.step(); };
export const rng = (seed: number) => { let x = seed >>> 0; return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32); };
export const bottle = (s: Session) => s.world.parts.find((p) => p.volatile && p.state === PartState.Intact);

/** The front wall as a 7 x 4 grid: what a scanning player sweeps and a blind one picks from. */
export const grid = (s: Session): Array<{ x: number; y: number; z: number }> => {
  const { W, wallTop } = s.world.info;
  const out: Array<{ x: number; y: number; z: number }> = [];
  for (let j = 0; j < 4; j++) for (let k = 0; k < 7; k++) out.push({ x: -W / 2 + 0.4 + (k * (W - 0.8)) / 6, y: 0.6 + (j * (wallTop - 1)) / 3, z: 0 });
  return out;
};

// ---------------------------------------------------------------- the screen

/** The phone the bots hold: an iPhone 13 in portrait, the game's own aiming view (render/pose.ts). */
const ASPECT = 390 / 664;
/** NOTAP=1: aim at the world point itself, as the bots did before they tapped (old numbers). */
const NOTAP = !!process.env.NOTAP;
/** Taps the bots made, how many the screen had to pull in from off its edge, and how many met nothing. */
export const TAPS = { n: 0, edge: 0, none: 0 };
const cams = new WeakMap<Session['world'], THREE.PerspectiveCamera>();
const camera = (s: Session): THREE.PerspectiveCamera => {
  let c = cams.get(s.world);
  if (!c) {
    const p = aimPose(s.world.info, ASPECT, false);
    c = new THREE.PerspectiveCamera(p.fov, ASPECT, 0.1, 400);
    c.position.set(p.pos.x, p.pos.y, p.pos.z);
    c.lookAt(p.look.x, p.look.y, p.look.z);
    c.updateMatrixWorld();
    c.updateProjectionMatrix();
    cams.set(s.world, c);
  }
  return c;
};
const v3 = new THREE.Vector3();

/**
 * Where a tap on the screen point that shows t actually aims (pickTarget, the game's own ray, from
 * the game's own camera): the face in front of it, a window as the window, a side wall the camera
 * cannot see as whatever covers it on screen. A point off the screen is tapped at its edge. A tap
 * that meets nothing leaves the aim where it was, as in the game.
 */
export function tap<T extends { x: number; y: number; z: number }>(s: Session, t: T, prev: { x: number; y: number; z: number } = t): T {
  if (NOTAP) return t;
  const c = camera(s);
  v3.set(t.x, t.y, t.z).project(c);
  TAPS.n++;
  const e = 0.98;
  if (Math.abs(v3.x) > e || Math.abs(v3.y) > e || v3.z > 1) TAPS.edge++;
  v3.set(Math.max(-e, Math.min(e, v3.x)), Math.max(-e, Math.min(e, v3.y)), 0.5).unproject(c).sub(c.position).normalize();
  const o = c.position;
  const at = pickTarget(s.world, { ox: o.x, oy: o.y, oz: o.z, dx: v3.x, dy: v3.y, dz: v3.z });
  if (!at) { TAPS.none++; return { ...t, x: prev.x, y: prev.y, z: prev.z }; }
  return { ...t, x: at.x, y: at.y, z: at.z };
}

/** What Inspect reads for a shot at t (tapped: what the player lines up by tapping where t shows). */
export const read = (s: Session, t: { x: number; y: number; z: number }, pull: number) => {
  const w = s.world;
  const m = s.mods();
  return inspectShot(w, predict(w, shotAt(w, 'standard', tap(s, t), pull, m).shot, m, 4), BALLS.standard, m.damage);
};

/** Where each kind of player shoots next. */
export function player(s: Session, mode: CaddieMode | 'heed-explain' | 'heed-judge' | 'scan' | 'blind', r: () => number, stuck = false): { x: number; y: number; z: number; pull: number } {
  const w = s.world;
  if (stuck && (mode === 'explain' || mode === 'heed-explain' || mode === 'judge' || mode === 'heed-judge')) {
    // The caddie escalates: its surest spot, and where it judges, the area of it named.
    const sp = surest(reachableWeakPoints(w, 12, s.mods()));
    if (sp && (mode === 'explain' || mode === 'heed-explain')) return area(s, sp, mode === 'heed-explain', r);
    if (sp && (sp.roof || sp.roofSupport)) return area(s, sp, mode === 'heed-judge', r, true); // 6079ced's judgePointer, when it had words
  }
  const g = grid(s);
  const pick = () => g[Math.floor(r() * g.length)]!;
  const pull = () => 0.85 + r() * 0.15;
  if (mode === 'blind') return { ...pick(), pull: pull() };
  if (mode === 'scan') {
    let best = g[0]!;
    let score = -1;
    for (const t of g) {
      const v = read(s, t, 1);
      const sc = v.roof * 1000 + v.threatened.length;
      if (sc > score) { score = sc; best = t; }
    }
    return { ...best, pull: 1 };
  }
  if (mode === 'judge') {
    // Line up three, ask about each, take the one it likes most (the most roof, then the most down).
    let best = { ...pick(), pull: pull() };
    let score = -1;
    for (let k = 0; k < 3; k++) {
      const t = { ...pick(), pull: pull() };
      const v = read(s, t, t.pull);
      const sc = v.roof * 1000 + v.threatened.length;
      if (sc > score) { score = sc; best = t; }
    }
    return best;
  }
  const spot = reachableWeakPoints(w, 1, s.mods())[0];
  if (mode === 'heed-judge') {
    let best = { ...pick(), pull: pull() };
    let score = -1;
    for (let k = 0; k < 6; k++) {
      const t = { ...pick(), pull: pull() };
      const v = read(s, t, t.pull);
      if (spot && spot.roof && v.roof >= spot.roof && v.roof - v.roofMasonry >= spot.roofSure) return t; // "I would not change it."
      const sc = v.roof * 1000 + v.threatened.length;
      if (sc > score) { score = sc; best = t; }
    }
    return best;
  }
  if (!spot) {
    const b = bottle(s);
    return b ? { x: b.x, y: b.y, z: b.z, pull: 1 } : { ...pick(), pull: pull() };
  }
  if (mode === 'point') {
    const lit = pointLit(w, spot);
    const p = w.parts[lit[Math.floor(r() * lit.length)] ?? spot.part]!;
    return { x: p.x, y: p.y, z: p.z, pull: pull() };
  }
  return area(s, spot, mode === 'heed-explain', r);
}

/** A player working the area the caddie names: heeding, sweeps it 3 x 3 with Inspect; following, a random point in it (or, judged, the best rated of three). */
export function area(s: Session, spot: CaddieSpot, heed: boolean, r: () => number, judged = false): { x: number; y: number; z: number; pull: number } {
  const w = s.world;
  const a = caddieArea(w, spot);
  const pull = () => 0.85 + r() * 0.15;
  const at = (): { x: number; y: number; z: number; pull: number } => {
    const y = a.y0 + r() * (a.y1 - a.y0);
    return a.wall === 'left' || a.wall === 'right' ? { x: a.x0, y, z: a.z0 + r() * (a.z1 - a.z0), pull: pull() } : { x: a.x0 + r() * (a.x1 - a.x0), y, z: a.z0, pull: pull() };
  };
  if (judged && !heed) {
    let best = at();
    let score = -1;
    for (let k = 0; k < 3; k++) {
      const t = k ? at() : best;
      const v = read(s, t, t.pull);
      const sc = v.roof * 1000 + v.threatened.length;
      if (sc > score) { score = sc; best = t; }
    }
    return best;
  }
  if (heed) {
    let best = { x: a.x0, y: a.y0, z: a.z0, pull: 1 };
    let score = -1;
    for (const fy of [0.2, 0.5, 0.8]) for (const fa of [0.2, 0.5, 0.8]) {
      const y = a.y0 + fy * (a.y1 - a.y0);
      const t = a.wall === 'left' || a.wall === 'right' ? { x: a.x0, y, z: a.z0 + fa * (a.z1 - a.z0) } : { x: a.x0 + fa * (a.x1 - a.x0), y, z: a.z0 };
      const v = read(s, t, 1);
      const sc = v.roof * 1000 + v.threatened.length;
      if (sc > score) { score = sc; best = { ...t, pull: 1 }; }
    }
    return best;
  }
  return at();
}

/** How a player reads a judge that leans (see leaning). */
interface Leaning {
  heed: boolean;
  /** The judge says only the bigger of the two ways (study). */
  coarse?: boolean;
  /** The judge leans only when the shot read would not keep pace (study). */
  pace?: boolean;
  /** A loose follower lands anywhere the way it is told, not a set step. */
  region?: boolean;
  /** Stuck (after), the judge also names the area of its surest spot, as 6079ced did (study). */
  area?: boolean;
}

/**
 * A named player: the mode it plays on a house, after how many shots in a row with no roof down
 * the caddie escalates for it (explain houses: its surest spot; judge houses without a lean: the
 * area of it, as 6079ced did), and, where the judge leans, how it reads the lean.
 */
export interface PlayerConfig {
  mode: (h: HouseDef) => Parameters<typeof player>[1];
  after: number;
  lean?: Leaning;
}
const follows = (h: HouseDef) => h.caddie;
const heeds = (h: HouseDef) => (h.caddie === 'point' ? 'point' : (`heed-${h.caddie}` as const));
export const CONFIGS: Record<string, PlayerConfig> = {
  // The game as it plays now: surest-spot escalation where it explains, a leaning judge.
  follow: { mode: follows, after: ESCALATE_AFTER, lean: { heed: false, region: true } },
  heed: { mode: heeds, after: ESCALATE_AFTER, lean: { heed: true } },
  // 6079ced: two-miss escalation everywhere, the judge names an area.
  'follow(esc2)': { mode: follows, after: 2 },
  'heed(esc2)': { mode: heeds, after: 2 },
  // 0667b63: the caddie fades, no escalation.
  'follow(fade)': { mode: follows, after: Infinity },
  'heed(fade)': { mode: heeds, after: Infinity },
  // Experiments.
  'follow(esc1)': { mode: follows, after: 1 },
  'heed(esc1)': { mode: heeds, after: 1 },
  'follow+dir': { mode: follows, after: ESCALATE_AFTER, lean: { heed: false } },
  'follow+dir1R': { mode: follows, after: ESCALATE_AFTER, lean: { heed: false, coarse: true, region: true } },
  'heed+dir1': { mode: heeds, after: ESCALATE_AFTER, lean: { heed: true, coarse: true } },
  'follow+dirpace': { mode: follows, after: ESCALATE_AFTER, lean: { heed: false, pace: true } },
  'heed+dirpace': { mode: heeds, after: ESCALATE_AFTER, lean: { heed: true, pace: true } },
  // The caddie pointing on every house, as before the fade.
  'follow+lean+esc1': { mode: follows, after: 1, lean: { heed: false, region: true, area: true } },
  'heed+lean+esc1': { mode: heeds, after: 1, lean: { heed: true, area: true } },
  'follow(old)': { mode: () => 'point', after: Infinity },
  scan: { mode: () => 'scan', after: Infinity },
  blind: { mode: () => 'blind', after: Infinity },
};

/** The next shot of a named player (CONFIGS), with its running stuck count. */
export function play(s: Session, h: HouseDef, name: string, r: () => number, state: { stuck: number }): { x: number; y: number; z: number; pull: number } {
  const c = CONFIGS[name];
  if (!c) throw new Error(`no player "${name}"; players: ${Object.keys(CONFIGS).join(', ')}`);
  if (c.lean && h.caddie === 'judge' && !(c.lean.area && state.stuck >= c.after)) return tap(s, leaning(s, h, r, { asks: c.lean.heed ? 6 : 3, ...c.lean }));
  return tap(s, player(s, c.mode(h), r, state.stuck >= c.after));
}

// ---------------------------------------------------------------- the leaning judge

/** Asks the last leaning() shot took (read by the study). */
export const ASKS = { n: 0 };

/** The judge would keep this reading, against the best spot (judgeLine's "I would not change it"). */
const keeps = (v: ReturnType<typeof read>, best: CaddieSpot | undefined): boolean =>
  !!best && best.roof > 0 && v.roof >= best.roof && v.roof - v.roofMasonry >= best.roofSure;

/**
 * A player with a judge that leans: lines up a shot, asks, moves the way it says, asks again,
 * up to `asks` times, and takes the best the judge read (or the first it would keep). heed moves a
 * steady 1.2 m on each axis named; a loose follower moves 0.6 to 1.8 m and lands a little off.
 * pace: the judge only leans when the shot read would not keep pace (roof sections still
 * needed over shots left, rounded up).
 */
export function leaning(s: Session, h: HouseDef, r: () => number, o: Leaning & { asks: number }): { x: number; y: number; z: number; pull: number } {
  const w = s.world;
  const spots = reachableWeakPoints(w, 12, s.mods());
  const best = spots[0];
  const g = grid(s);
  const { W, wallTop, interior: box } = w.info;
  const pull = () => 0.85 + r() * 0.15;
  let t = { ...g[Math.floor(r() * g.length)]!, pull: pull() };
  let pick = t;
  /** Where the aim is now: a tap that meets nothing leaves it there, as in the game. */
  let last = t;
  let score = -1;
  const pace = Math.ceil((h.roof - sections(s)[0]) / s.shotsLeft);
  for (let k = 0; k < o.asks; k++) {
    // The shot as tapped: the judge reads it, and the next move starts from it.
    t = tap(s, t, last);
    last = t;
    const v = read(s, t, t.pull);
    ASKS.n = k + 1;
    if (keeps(v, best)) return t;
    const sc = v.roof * 1000 + v.threatened.length;
    if (sc > score) { score = sc; pick = t; }
    if (!best || !best.roof || (o.pace && v.roof >= pace)) {
      // Nothing to lean on: line up another at random, as the plain judge player does.
      t = { ...g[Math.floor(r() * g.length)]!, pull: pull() };
      continue;
    }
    // What the game says (lean), read the way this player reads it.
    const l = { ...lean(w, t, best) };
    // As the judge says it: falling short at this pull, no higher or lower (judgeLine).
    if (!shotAt(w, 'standard', t, t.pull, s.mods()).reach) l.up = 0;
    if (o.coarse && l.across && l.up) {
      const p = w.parts[best.part]!;
      const da = l.on === 'left' || l.on === 'right' ? t.z - p.z : p.x - t.x;
      if (Math.abs(da) >= Math.abs(p.y - t.y)) l.up = 0;
      else l.across = 0;
    }
    const step = () => (o.heed ? 1.2 : 0.6 + r() * 1.2);
    if (l.wall) {
      // Another wall: somewhere on it.
      const y = 0.6 + r() * (wallTop - 1);
      t = l.wall === 'left' || l.wall === 'right'
        ? { x: l.wall === 'left' ? box.minX : box.maxX, y, z: box.minZ + 0.4 + r() * (box.maxZ - box.minZ - 0.8), pull: pull() }
        : { x: -W / 2 + 0.4 + r() * (W - 0.8), y, z: 0, pull: pull() };
      continue;
    }
    const side = l.on === 'left' || l.on === 'right';
    // Across, as the tee sees it, from aLo to aHi; heed steps, a loose follower lands anywhere that way.
    const a = side ? -t.z : t.x;
    const [aLo, aHi] = side ? [-(box.maxZ - 0.2), -(box.minZ + 0.2)] : [-W / 2 + 0.2, W / 2 - 0.2];
    const [yLo, yHi] = [0.3, wallTop - 0.2];
    const toward = (v: number, d: number, lo: number, hi: number): number =>
      !d ? v : o.region ? v + (d > 0 ? hi - v : lo - v) * r() : Math.max(lo, Math.min(hi, v + d * step()));
    const na = toward(a, l.across, aLo, aHi);
    const y = toward(t.y, l.up, yLo, yHi);
    t = side ? { x: t.x, y, z: -na, pull: pull() } : { x: na, y, z: t.z, pull: pull() };
    if (!l.across && !l.up) {
      // "Close": a nudge along the wall.
      const n = (r() - 0.5) * 0.4;
      t = side ? { ...t, z: t.z + n, y: t.y + (r() - 0.5) * 0.4 } : { ...t, x: t.x + n, y: t.y + (r() - 0.5) * 0.4 };
    }
  }
  return pick;
}
