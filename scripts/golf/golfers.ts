import { aimOff, pureShotAt, shotAt } from '../../src/golf/game/solve';
import { TEMPO, strikeAt } from '../../src/golf/game/tempo';
import { TIPPING, type HoleDef } from '../../src/golf/game/holes';
import { impactView } from '../../src/golf/game/solve';
import { predict } from '../../src/golf/sim/aim';
import { BALLS } from '../../src/golf/sim/balls';
import { PartState } from '../../src/golf/sim/parts';
import { STRIKE } from '../../src/golf/sim/strike';
import { isStructure, type Shot, type World } from '../../src/golf/sim/world';
import { newHole, settle } from '../../tests/golf-hole-replay';
import { cloneWorld } from './clone';
import { gauss, mulberry } from './players';

/**
 * The golfers who play the courses to set par (course.tune.test.ts). They play the real thing: the
 * same session, the same swing, one standard ball. What separates them is what they can see and
 * how steady they are.
 */

export type Spot = { x: number; y: number; z: number };

/** Places worth aiming at on the house as it stands: the bottles, the cracks, the corners, the walls and the roof. */
export function spots(w: World): Spot[] {
  const out: Spot[] = [];
  const add = (p: Spot): void => void out.push({ x: p.x, y: p.y, z: p.z });
  for (const p of w.parts) if (p.volatile && p.state === PartState.Intact) add(p);
  const lines = new Map<number, Spot[]>();
  for (const p of w.parts) if (p.fault !== undefined && p.state === PartState.Intact) (lines.get(p.fault) ?? lines.set(p.fault, []).get(p.fault)!).push(p);
  for (const l of lines.values()) {
    l.sort((a, b) => a.y - b.y);
    for (const k of [0.15, 0.5, 0.85]) add(l[Math.floor((l.length - 1) * k)]!);
  }
  const { W, D, wallTop, ridgeY } = w.info;
  for (let y = 1.2; y < wallTop; y += 1.3) for (let x = -W / 2 + 0.4; x <= W / 2; x += 1.5) out.push({ x, y, z: 0 });
  for (let y = 1.2; y < wallTop; y += 1.5) for (const s of [-1, 1]) out.push({ x: (s * W) / 2, y, z: -1 });
  for (let x = -W / 2 + 0.6; x <= W / 2; x += 2.2) out.push({ x, y: wallTop + 0.6, z: -0.8 }, { x, y: ridgeY - 0.5, z: -D / 2 });
  // The back wall, once it shows.
  for (let x = -W / 2 + 0.4; x <= W / 2; x += 2) out.push({ x, y: 1.6, z: -D });
  return out;
}

/** What a full, pure shot at a spot is forecast to bring down (weight of structure), as Inspect and the caddie read it. */
export function forecastAt(w: World, t: Spot): number {
  const a = pureShotAt(w, 'standard', t, 1);
  if (!a.reach) return 0;
  const v = impactView(w, predict(w, a.shot, undefined, 4), BALLS.standard, STRIKE.punch);
  if (!v.patch.length) return 0;
  let sum = 0;
  for (const id of new Set([...v.patch, ...w.forecast(v.patch).parts])) if (isStructure(w.parts[id]!)) sum += w.parts[id]!.weight;
  return sum;
}

export interface Golfer {
  /** How well the house is read: spread (share) of the error on what each spot looks worth. */
  read: number;
  /** How many places they look at before each stroke. */
  looks: number;
  /** Aim error (m, one standard deviation). */
  hand: number;
  /** Timing error (ms, one standard deviation). */
  tempo: number;
}

/** A good player: knows what to look for, reads it well but not perfectly, and is a little off the beat. */
export const SKILLED: Golfer = { read: 0.3, looks: 99, hand: 0.18, tempo: 60 };
/** Somebody a few holes in: looks at a handful of places, and swings a bit loose. */
export const CASUAL: Golfer = { read: 0.6, looks: 6, hand: 0.35, tempo: 95 };
/** No read at all: any brick will do. */
export const BLIND: Golfer = { read: 0, looks: 1, hand: 0.35, tempo: 95 };

const opening = new WeakMap<HoleDef, Array<{ t: Spot; v: number }>>();

/** One hole played out. Returns the strokes taken (or max + 1 if the house is still up after max). */
export function playHole(h: HoleDef, g: Golfer, seed: number, max = 10): { strokes: number; left: number[] } {
  const r = mulberry(seed * 7919 + 17);
  const s = newHole(h);
  const left: number[] = [];
  while (s.shotsUsed < max && !s.completed) {
    const w = s.world;
    let rated = s.shotsUsed === 0 ? opening.get(h) : undefined;
    if (!rated) {
      let list = spots(w);
      if (g.looks < 99) list = list.map((t) => ({ t, k: r() })).sort((a, b) => a.k - b.k).slice(0, g.looks).map((x) => x.t);
      rated = list.map((t) => ({ t, v: g.looks > 1 ? forecastAt(w, t) : 1 }));
      if (s.shotsUsed === 0 && g.looks === 99) opening.set(h, rated);
    }
    let best = rated[0]!;
    let bv = -1;
    for (const c of rated) {
      const v = c.v * Math.max(0.05, 1 + g.read * gauss(r));
      if (v > bv) { bv = v; best = c; }
    }
    const at = aimOff(w, 'standard', best.t, 1);
    const shot = shotAt(w, 'standard', { x: at.x + gauss(r) * g.hand, y: Math.max(0.2, at.y + gauss(r) * g.hand), z: at.z }, 1, undefined, strikeAt(TEMPO.firstBeatMs + gauss(r) * g.tempo)).shot;
    s.fire(shot);
    settle(s);
    left.push(Math.round(w.standing() * 100));
  }
  return { strokes: s.completed ? s.shotsUsed : max + 1, left };
}

/** The best line a machine can find: every spot tried for real, the one that leaves least standing taken. */
export function bestLine(h: HoleDef, max = 8): { shots: Shot[]; left: number[] } {
  let w = newHole(h).world;
  if (h.wind) w.wind = { ...h.wind };
  const shots: Shot[] = [];
  const left: number[] = [];
  while (shots.length < max && w.standing() * 100 > TIPPING) {
    let best: { w: World; shot: Shot; v: number } | null = null;
    for (const t of spots(w)) {
      const a = pureShotAt(w, 'standard', t, 1);
      if (!a.reach) continue;
      const c = cloneWorld(w);
      c.launch(a.shot);
      c.runUntilSettled(12);
      const v = c.standing();
      if (!best || v < best.v - 1e-6) best = { w: c, shot: a.shot, v };
    }
    if (!best) break;
    w = best.w;
    w.drainEvents();
    shots.push(best.shot);
    left.push(Math.round(best.v * 100));
  }
  return { shots, left };
}
