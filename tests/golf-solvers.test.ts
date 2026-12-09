import { describe, expect, test } from 'vitest';
import { HOUSES, houseLevel } from '../src/golf/game/houses';
import { PartState, type Part } from '../src/golf/sim/parts';
import { Session } from '../src/golf/sim/session';

// The support and load solvers behind the physics and the forecast were made faster. These are
// the versions they replaced, word for word: on any house, with any parts knocked out, the new
// ones must give exactly the same numbers. (The dangling else in computeLoadsRef is how loads
// have always been passed on; the new code keeps it on purpose.)
const STAND_INF = 1 << 20;

function standCostRef(P: Part[], supportOrder: number[]): Int32Array {
  const N = P.length;
  const INF = STAND_INF;
  const cost = new Int32Array(N).fill(INF);
  const isUp = (i: number): boolean => (P[i] as Part).state === PartState.Intact && (cost[i] as number) <= (P[i] as Part).span;
  for (let i = 0; i < N; i++) {
    const p = P[i] as Part;
    if (p.state === PartState.Intact && p.groups.length === 0) cost[i] = 0;
  }
  const evalCost = (p: Part): number => {
    let cv = INF;
    if (p.groups.length) {
      cv = 0;
      for (let gi = 0; gi < p.groups.length; gi++) {
        const g = p.groups[gi] as number[];
        const need = p.need?.[gi] ?? 1;
        // Masonry inherits the weakest standing support under it, so an undercut column stays
        // undercut all the way up; everything else only needs its supports to be standing.
        let best = INF;
        let worst = 0;
        let up = 0;
        for (const m of g) {
          if (!isUp(m)) continue;
          up++;
          const c = cost[m] as number;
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
    for (const m of p.lateral) if (isUp(m) && (cost[m] as number) + 1 < cl) cl = (cost[m] as number) + 1;
    const c = Math.min(cv, cl);
    return c <= p.span ? c : INF;
  };
  // Every rule above is monotone, so sweeping in support order from "nothing stands" settles on
  // the right answer; sideways hangs need a few sweeps to spread along a course.
  for (let sweep = 0; sweep < 40; sweep++) {
    let changed = false;
    for (const i of supportOrder) {
      const p = P[i] as Part;
      if (p.state !== PartState.Intact || p.groups.length === 0) continue;
      const c = evalCost(p);
      if (c !== cost[i]) {
        cost[i] = c;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return cost;
}

function computeLoadsRef(P: Part[], cost: Int32Array, load: Float64Array): void {
  const N = P.length;
  const isUp = (i: number): boolean => (P[i] as Part).state === PartState.Intact && (cost[i] as number) <= (P[i] as Part).span;
  const parents: number[][] = new Array(N);
  const indeg = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    if (!isUp(i)) continue;
    const p = P[i] as Part;
    if (p.groups.length === 0) {
      parents[i] = [];
      continue;
    }
    let vertical = true;
    const ps: number[] = [];
    p.groups.forEach((g, gi) => {
      if (g.filter(isUp).length < Math.max(1, p.need?.[gi] ?? 1)) vertical = false;
    });
    if (vertical) for (const g of p.groups) for (const m of g) if (isUp(m)) ps.push(m);
    else {
      let best = -1;
      for (const m of p.lateral) if (isUp(m) && (best < 0 || (cost[m] as number) < (cost[best] as number))) best = m;
      if (best >= 0) ps.push(best);
    }
    parents[i] = ps;
  }
  for (let i = 0; i < N; i++) for (const m of parents[i] ?? []) indeg[m] = (indeg[m] as number) + 1;
  load.fill(0);
  const order: number[] = [];
  for (let i = 0; i < N; i++) if (parents[i] && indeg[i] === 0) order.push(i);
  for (let oi = 0; oi < order.length; oi++) {
    const i = order[oi] as number;
    const p = P[i] as Part;
    load[i] = (load[i] as number) + p.weight;
    const ps = parents[i] as number[];
    if (!ps.length) continue;
    const vertical = p.groups.length && p.groups.every((g, gi) => g.filter(isUp).length >= Math.max(1, p.need?.[gi] ?? 1));
    if (vertical) {
      const share = (load[i] as number) / p.groups.length;
      for (const g of p.groups) {
        const up = g.filter(isUp);
        for (const m of up) load[m] = (load[m] as number) + share / up.length;
      }
    } else load[ps[0] as number] = (load[ps[0] as number] as number) + (load[i] as number);
    for (const m of ps) {
      indeg[m] = (indeg[m] as number) - 1;
      if (indeg[m] === 0) order.push(m);
    }
  }
}

interface Solvers {
  parts: Part[];
  supportOrder: number[];
  standCost(): Int32Array;
  computeLoads(cost: Int32Array, load: Float64Array): void;
}

describe('support and load solvers', () => {
  for (const h of HOUSES) {
    test(h.id, () => {
      const w = new Session(houseLevel(h), 7).world as unknown as Solvers;
      let seed = 11;
      const r = (): number => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
      for (let t = 0; t < 24; t++) {
        const gone: number[] = [];
        const n = 1 + Math.floor(r() * 40);
        for (let k = 0; k < n; k++) {
          const p = w.parts[Math.floor(r() * w.parts.length)] as Part;
          if (p.state === PartState.Intact) { p.state = PartState.Gone; gone.push(p.id); }
        }
        const a = w.standCost();
        const b = standCostRef(w.parts, w.supportOrder);
        expect(Array.from(a)).toEqual(Array.from(b));
        const la = new Float64Array(a.length);
        const lb = new Float64Array(a.length);
        w.computeLoads(a, la);
        computeLoadsRef(w.parts, b, lb);
        expect(Array.from(la)).toEqual(Array.from(lb));
        if (t % 3 === 2) for (const id of gone) (w.parts[id] as Part).state = PartState.Intact;
      }
    });
  }
});
