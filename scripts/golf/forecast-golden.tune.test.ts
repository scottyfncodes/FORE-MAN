import PAR from '../../tests/golf-par.json';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { HOUSES } from '../../src/golf/game/houses';
import { reachableWeakPoints, shotAt } from '../../src/golf/game/solve';
import { predict } from '../../src/golf/sim/aim';
import { BALLS } from '../../src/golf/sim/balls';
import { goldenWorld, projectionHash } from '../../tests/golf-forecast-golden';

// Writes tests/golf-forecast-golden.json: World.forecast on the patches the caddie's search and
// Inspect really ask about, on a fresh house and after the first par shot, recorded from a known
// good implementation. tests/golf-forecast.test.ts checks every later version gives the same.
// Re-record only when the forecast's rules change on purpose:
//   npx vitest run --config scripts/golf/vitest.config.ts scripts/golf/forecast-golden
// When only the par line changed (the forecast's rules did not), SHOTS=1 re-records just the
// after-the-first-shot keys and keeps the fresh-house ones as they were.
test('record forecast golden', () => {
  const file = new URL('../../tests/golf-forecast-golden.json', import.meta.url);
  const only = process.env.SHOTS ? [Number(process.env.SHOTS)] : [0, 1];
  const out: Record<string, Array<{ ids: number[]; hash: string }>> = process.env.SHOTS ? JSON.parse(readFileSync(file, 'utf8')) : {};
  for (const h of HOUSES) {
    for (const shots of only) {
      const { session: s } = goldenWorld(h.id, shots, (PAR as Record<string, number[][]>)[h.id] ?? []);
      const w = s.world;
      const seen: number[][] = [];
      const orig = w.forecast.bind(w);
      w.forecast = (ids: number[]) => (seen.push([...ids]), orig(ids));
      reachableWeakPoints(w, 1, s.mods());
      w.forecast = orig;
      const step = Math.max(1, Math.floor(seen.length / 16));
      const picked = seen.filter((_, i) => i % step === 0).slice(0, 16);
      const W = w.info.W;
      for (const y of [0.7, w.info.wallTop - 0.35]) for (let k = 0; k < 3; k++) {
        const m = s.mods();
        const pr = predict(w, shotAt(w, 'standard', { x: -W / 2 + 0.5 + (k * (W - 1)) / 2, y, z: 0 }, 1, m).shot, m, 4);
        const c = pr.contact, v = pr.velocity;
        if (c && v) { const p = w.impactPatch(c, v.x, v.y, v.z, BALLS.standard, m.damage); if (p.length) picked.push(p); }
      }
      out[`${h.id}/${shots}`] = picked.map((ids) => ({ ids, hash: projectionHash(w.forecast(ids)) }));
    }
  }
  writeFileSync(file, JSON.stringify(out));
}, 1_800_000);
