import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { HOUSES, houseLevel } from '../../src/golf/game/houses';
import { aimOff, shotAt } from '../../src/golf/game/solve';
import { Session } from '../../src/golf/sim/session';
import { parCandidates, parMetric } from './players';

// Greedy bot: each shot, tries a spread of targets on a copy of the house and keeps the one that
// brings the most down. Prints the destruction after each shot. Used to set roof jobs (in sections), par and budgets.
// HOUSE=h3 limits it to one house; SHOTS sets how many shots to play (default: the house's par).
// It plays the way a good player does: aims off for the wind (solve.ts aimOff) and strikes every
// shot pure. What it records is where it touched, so the par test replays the same pure strikes.
type Target = { x: number; y: number; z: number };

const metric = (s: Session): number => (process.env.METRIC === 'all' ? s.world.destruction() : parMetric(s));

/** The par line: the bot's targets, played, and where each was touched (aimed off for the wind). */
export const touches = new WeakMap<Session, Target[]>();

function play(id: string, targets: Target[]): Session {
  const h = HOUSES.find((q) => q.id === id)!;
  const lv = houseLevel(h);
  const E = process.env;
  const spec = { ...lv.house, ...(E.PUNCH ? { punch: Number(E.PUNCH) } : {}), ...(E.CASCADE ? { cascade: Number(E.CASCADE) } : {}), ...(E.STRENGTH ? { strength: Number(E.STRENGTH) } : {}) };
  const s = new Session({ ...lv, house: spec, shots: 99, par: 99, objectives: [{ kind: 'destruction', pct: 101 }] }, 7, { fastResolve: true });
  const touched: Target[] = [];
  for (const t of targets) {
    const at = aimOff(s.world, 'standard', t, 1, s.mods());
    touched.push({ x: at.x, y: at.y, z: at.z });
    s.fire(shotAt(s.world, 'standard', at, 1, s.mods(), 0).shot);
    for (let i = 0; i < 6000 && s.phase !== 'aim'; i++) s.step();
  }
  touches.set(s, touched);
  return s;
}

const candidates = (s: Session): Target[] => parCandidates(s);

test('par', () => {
  const only = process.env.HOUSE;
  const record: Record<string, number[][]> = {};
  for (const h of HOUSES) {
    const depth = Number(process.env.SHOTS ?? 7);
    if (only && !only.split(',').includes(h.id)) continue;
    const chosen: Target[] = [];
    const line: string[] = [];
    const t0 = Date.now();
    for (let k = 0; k < depth; k++) {
      const base = play(h.id, chosen);
      let best: Target | null = null;
      let bestPct = metric(base);
      for (const c of candidates(base)) {
        const pct = metric(play(h.id, [...chosen, c]));
        if (pct > bestPct + 1e-4) { bestPct = pct; best = c; }
      }
      if (!best) break;
      chosen.push(best);
      const r = play(h.id, chosen);
      const sec = r.world.roofSections();
      line.push(`sections ${sec.down}/${sec.total} all ${(r.world.destruction() * 100).toFixed(0)}%`);
      line.push(`${(bestPct * 100).toFixed(0)}%@(${best.x.toFixed(1)},${best.y.toFixed(1)},${best.z.toFixed(1)})`);
      if (sec.down >= h.roof) break;
    }
    record[h.id] = touches.get(play(h.id, chosen))!.map((c) => [c.x, c.y, c.z]);
    console.log(`${h.id} ${h.name} parts ${play(h.id, []).world.parts.length} goal ${h.roof} sections: ${line.join(' ')}  [${((Date.now() - t0) / 1000).toFixed(0)}s]`);
  }
  // WRITE=1 records the lines the par test replays (WRITE=some/file.json: there, to merge later).
  if (process.env.WRITE) {
    const file = process.env.WRITE === '1' ? 'tests/golf-par.json' : process.env.WRITE;
    const old = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, number[][]>) : {};
    writeFileSync(file, `${JSON.stringify({ ...old, ...record }, null, 1)}\n`);
  }
});
