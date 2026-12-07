import PAR from '../../tests/golf-par.json';
import { test } from 'vitest';
import { HOUSES, houseLevel } from '../../src/golf/game/houses';
import { caddieArea, pointLit, type CaddieMode } from '../../src/golf/game/caddie';
import { inspectShot, reachableWeakPoints, shotAt } from '../../src/golf/game/solve';
import { predict } from '../../src/golf/sim/aim';
import { BALLS } from '../../src/golf/sim/balls';
import { PartState } from '../../src/golf/sim/parts';
import { Session } from '../../src/golf/sim/session';

// Before/after numbers for the structural-readability work (`pnpm compare`):
//   par:     the recorded par line replayed; per shot, roof sections down / total and the roof share.
//   hint:    a player who only ever shoots the spot the game points at (then a gas bottle), dead on.
//   novice:  N seeded runs of the same player, a little off target and at any pull from 60%.
//   players: N seeded runs each of three players, on what the game actually shows them:
//     follow   does what the caddie says and nothing else: the yellow where it points (a lit part,
//              pull 85 to 100%), somewhere in the area it names where it explains, and where it only
//              judges, lines up three shots at random and takes the one it rates best.
//     (old)    the same follower with the caddie pointing on every house, as before the fade.
//     heed     a follower who also does what the caddie's words ask: where it explains, sweeps the
//              area it names with Inspect (3 x 3) and takes the most roof; where it judges, keeps
//              lining up shots (up to 6) until the caddie says it would not change it.
//     scan     no caddie: sweeps a 7 x 4 grid of the front wall with Inspect, takes the most roof.
//     blind    no help at all: a random point on the same grid, pull 85 to 100%.
// hint and novice aim at the caddie's own spot on every house: the forecast's ceiling, not a player.
// Written to run against older versions too (the pointed-at spot was a bare part id there).
const sections = (s: Session): [number, number] => {
  let all = 0;
  let down = 0;
  for (const p of s.world.parts) if (p.kind === 'deck' && p.tags.includes('roof')) { all++; if (p.state !== PartState.Intact) down++; }
  return [down, all];
};
const settle = (s: Session): void => { for (let i = 0; i < 8000 && s.phase !== 'aim'; i++) s.step(); };
const rng = (seed: number) => { let x = seed >>> 0; return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32); };
const bottle = (s: Session) => s.world.parts.find((p) => p.volatile && p.state === PartState.Intact);
/** The spot the game points at first, as a part id. */
const spot = (s: Session): number | undefined => {
  const lit = reachableWeakPoints(s.world, 1) as unknown as Array<number | { part: number }>;
  const first = lit[0];
  return first === undefined ? bottle(s)?.id : typeof first === 'number' ? first : first.part;
};

test('compare', () => {
  const ids = (process.env.HOUSES ?? HOUSES.map((h) => h.id).join(',')).split(',');
  const N = Number(process.env.N ?? 12);
  const totals: Record<string, [number, number, number]> = {};
  for (const id of ids) {
    const h = HOUSES.find((q) => q.id === id)!;
    const out: string[] = [];
    {
      const s = new Session(houseLevel(h), 7, { fastResolve: true });
      const line: string[] = [];
      for (const [x, y, z] of (PAR as Record<string, number[][]>)[id] ?? []) {
        if (s.completed) break;
        s.fire(shotAt(s.world, 'standard', { x, y, z }, 1, s.mods()).shot);
        settle(s);
        const [d, a] = sections(s);
        line.push(`${d}/${a}`);
      }
      out.push(`par[${s.completed ? `done in ${s.shotsUsed}` : 'NOT done'}] ${line.join(' ')}`);
    }
    {
      const s = new Session(houseLevel(h), 7, { fastResolve: true });
      while (s.shotsLeft > 0 && !s.completed) {
        const t = s.world.parts[spot(s) ?? 0]!;
        s.fire(shotAt(s.world, 'standard', t, 1, s.mods()).shot);
        settle(s);
      }
      const [d, a] = sections(s);
      out.push(`hint[${s.completed ? `done in ${s.shotsUsed}` : 'fail'} ${d}/${a}]`);
    }
    {
      let wins = 0;
      const fin: number[] = [];
      for (let n = 0; n < N; n++) {
        const r = rng(n * 97 + 13);
        const s = new Session(houseLevel(h), 7, { fastResolve: true });
        const w = s.world;
        while (s.shotsLeft > 0 && !s.completed) {
          const p = w.parts[spot(s) ?? 0]!;
          s.fire(shotAt(w, 'standard', { x: p.x + (r() - 0.5) * 0.8, y: p.y + (r() - 0.5) * 0.6, z: p.z }, 0.6 + r() * 0.4, s.mods()).shot);
          settle(s);
        }
        if (s.completed) wins++;
        fin.push(sections(s)[0]);
      }
      fin.sort((a, b) => a - b);
      out.push(`novice ${wins}/${N} median sections ${fin[Math.floor(N / 2)]}`);
    }
    const players = [['follow', h.caddie], ['heed', h.caddie === 'point' ? 'point' : `heed-${h.caddie}`], ['follow(old)', 'point'], ['scan', 'scan'], ['blind', 'blind']] as const;
    const only = process.env.PLAYERS?.split(',');
    for (const [name, mode] of players.filter(([n]) => !only || only.includes(n))) {
      const runs = mode === 'scan' ? 1 : N;
      let wins = 0;
      let under = 0;
      const used: number[] = [];
      for (let n = 0; n < runs; n++) {
        const r = rng(n * 131 + 7);
        const s = new Session(houseLevel(h), 7, { fastResolve: true });
        while (s.shotsLeft > 0 && !s.completed) {
          const t = player(s, mode, r);
          s.fire(shotAt(s.world, 'standard', t, t.pull, s.mods()).shot);
          settle(s);
        }
        if (s.completed) { wins++; used.push(s.shotsUsed); if (s.shotsUsed < h.par) under++; }
      }
      const row = (totals[name] ??= [0, 0, 0]);
      row[0] += wins; row[1] += runs; row[2] += under;
      out.push(`${name} ${wins}/${runs}${under ? ` (${under} under par)` : ''}`);
    }
    console.log(`${id}: ${out.join(' | ')}`);
  }
  console.log(`players, all houses: ${Object.entries(totals).map(([k, [w, n, u]]) => `${k} ${w}/${n} cleared, ${u} under par`).join(' | ')}`);
}, 3_600_000);

/** The front wall as a 7 x 4 grid: what a scanning player sweeps and a blind one picks from. */
const grid = (s: Session): Array<{ x: number; y: number; z: number }> => {
  const { W, wallTop } = s.world.info;
  const out: Array<{ x: number; y: number; z: number }> = [];
  for (let j = 0; j < 4; j++) for (let k = 0; k < 7; k++) out.push({ x: -W / 2 + 0.4 + (k * (W - 0.8)) / 6, y: 0.6 + (j * (wallTop - 1)) / 3, z: 0 });
  return out;
};

/** What Inspect reads for a shot at t. */
const read = (s: Session, t: { x: number; y: number; z: number }, pull: number) => {
  const w = s.world;
  const m = s.mods();
  return inspectShot(w, predict(w, shotAt(w, 'standard', t, pull, m).shot, m, 4), BALLS.standard, m.damage);
};

/** Where each kind of player shoots next. */
function player(s: Session, mode: CaddieMode | 'heed-explain' | 'heed-judge' | 'scan' | 'blind', r: () => number): { x: number; y: number; z: number; pull: number } {
  const w = s.world;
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
  const a = caddieArea(w, spot);
  if (mode === 'heed-explain') {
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
  const y = a.y0 + r() * (a.y1 - a.y0);
  return a.wall === 'left' || a.wall === 'right'
    ? { x: a.x0, y, z: a.z0 + r() * (a.z1 - a.z0), pull: pull() }
    : { x: a.x0 + r() * (a.x1 - a.x0), y, z: a.z0, pull: pull() };
}
