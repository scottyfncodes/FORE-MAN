import PAR from '../../tests/golf-par.json';
import { test } from 'vitest';
import { HOUSES, houseLevel } from '../../src/golf/game/houses';
import { reachableWeakPoints, shotAt } from '../../src/golf/game/solve';
import { PartState } from '../../src/golf/sim/parts';
import { Session } from '../../src/golf/sim/session';

// Before/after numbers for the structural-readability work (`pnpm compare`):
//   par:     the recorded par line replayed; per shot, roof sections down / total and the roof share.
//   hint:    a player who only ever shoots the spot the game points at (then a gas bottle), dead on.
//   novice:  N seeded runs of the same player, a little off target and at any pull from 60%.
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
    console.log(`${id}: ${out.join(' | ')}`);
  }
}, 3_600_000);
