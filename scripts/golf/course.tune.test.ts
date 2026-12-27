import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'vitest';
import { HOLES } from '../../src/golf/game/holes';
import { newHole, replay } from '../../tests/golf-hole-replay';
import { BLIND, CASUAL, SKILLED, bestLine, playHole } from './golfers';

const E = process.env;
const pick = E.H ? E.H.split(',') : null;
const N = Number(E.N ?? 10);
const say = (s: string): void => console.log(s);

const LINES = new URL('../../tests/golf-course.json', import.meta.url);

/**
 * `pnpm course`: every hole played by the golfers who set par. H=t1,t2 picks holes, N the rounds
 * each. The best line found is replayed the way a round is played and, with REC=1, kept in
 * tests/golf-course.json, where the tests replay it.
 */
for (const h of HOLES.filter((x) => !pick || pick.some((p) => x.id.startsWith(p)))) {
  test.concurrent(h.id, async () => {
    const t0 = Date.now();
    const s = newHole(h);
    for (let i = 0; i < 480; i++) s.step();
    const ev = s.takeEvents();
    const stable = !ev.some((e) => e.t === 'creak' || e.t === 'break' || e.t === 'release' || e.t === 'lean');
    const line = E.NOBEST ? null : bestLine(h);
    if (line && E.REC) {
      const r = replay(h, line.shots);
      if (!r.down) return say(`${h.id} the line does not replay: ${JSON.stringify(r)}`);
      const all = existsSync(LINES) ? (JSON.parse(readFileSync(LINES, 'utf8')) as Record<string, unknown>) : {};
      all[h.id] = line.shots.slice(0, r.strokes);
      writeFileSync(LINES, `{\n${HOLES.filter((x) => all[x.id]).map((x) => `  "${x.id}": ${JSON.stringify(all[x.id])}`).join(',\n')}\n}\n`);
    }
    const mean = (g: typeof SKILLED, n: number): [number, string] => {
      const l = Array.from({ length: n }, (_, i) => playHole(h, g, i + 1).strokes).sort((a, b) => a - b);
      return [l.reduce((a, b) => a + b, 0) / n, l.join('')];
    };
    if (E.NOBOTS) return say(`${h.id} best ${line!.shots.length} ${line!.left.join('>')} ${stable ? '' : 'UNSTABLE'} [${((Date.now() - t0) / 1000).toFixed(0)}s]`);
    const [sk, sl] = mean(SKILLED, N);
    const [ca, cl] = mean(CASUAL, Math.ceil(N / 2));
    const [bl, bb] = mean(BLIND, Math.ceil(N / 3));
    say(`${h.id} ${h.name.padEnd(18)} par ${h.par} ${stable ? '' : 'UNSTABLE '}| best ${line ? line.shots.length + ' ' + line.left.join('>') : '-'} | skilled ${sk.toFixed(1)} ${sl} | casual ${ca.toFixed(1)} ${cl} | blind ${bl.toFixed(1)} ${bb} [${((Date.now() - t0) / 1000).toFixed(0)}s]`);
  });
}
