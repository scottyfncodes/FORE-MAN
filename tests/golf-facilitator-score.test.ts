import { describe, expect, it } from 'vitest';
import { summarize } from '../src/golf/ui/playtest';
// @ts-expect-error: a plain .mjs script with no types (scripts/golf/facilitator).
import { counts, expectedRows, fillLogRow, matrixFromSheet, readSheet, score } from '../scripts/golf/facilitator/score.mjs';
import sheetText from '../docs/usability/judge-playtest/observation-sheet.md?raw';
import playtestSource from '../src/golf/ui/playtest.ts?raw';

/** Every source file under src/, as text. */
const SOURCES = import.meta.glob<string>('../src/**/*.{ts,js,mjs}', { query: '?raw', import: 'default', eager: true });

type E = { t: number; type: string } & Record<string, unknown>;

/** A small seeded generator, so a failure names a seed that reproduces it. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => ((s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0) / 2 ** 32);
}

/** A random record shaped the way play.ts writes one: attempts at houses with asks, answers and shots. */
function randomRecord(seed: number): E[] {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
  const dir = (): -1 | 0 | 1 => pick([-1, 0, 0, 1] as const);
  // Aims on a 0.1 m grid, so moves land on both sides of 0.3 m.
  const grid = (): number => Math.round((r() * 4 - 2) * 10) / 10;
  const out: E[] = [];
  let t = 0;
  const attempts = new Map<string, number>();
  for (let a = 0; a < 1 + Math.floor(r() * 4); a++) {
    const house = pick(['h6', 'h8', 'h10']);
    const attempt = (attempts.get(house) ?? 0) + 1;
    attempts.set(house, attempt);
    const base = { house, attempt };
    out.push({ t: t++, type: 'start', ...base, caddie: 'judge', judge: 'lean' });
    let aim = [grid(), grid() + 2, grid()];
    let pull = 0.85;
    let shot = 0;
    for (let k = 0; k < 3 + Math.floor(r() * 12); k++) {
      const roll = r();
      if (roll < 0.35) {
        // Move (or not) and ask, then the answer.
        if (r() < 0.6) aim = aim.map((v) => Math.round((v + (r() * 1.2 - 0.6)) * 10) / 10);
        if (r() < 0.15) pull = pick([0.6, 0.85, 1]);
        const face = pick(['front', 'front', 'left', 'right', 'back']);
        out.push({ t: t++, type: 'ask', ...base, shot: shot + 1, aim: r() < 0.05 ? null : [...aim], face, pull });
        const corner = r() < 0.2 ? pick(['left', 'right'] as const) : undefined;
        const wall = !corner && r() < 0.15 ? pick(['front', 'left', 'right', 'back']) : null;
        const lean = r() < 0.1 ? null : { wall, on: corner ? 'front' : pick(['front', 'left', 'right']), across: wall ? 0 : dir(), up: wall ? 0 : dir(), ...(corner ? { corner } : {}) };
        const leanSaid = r() < 0.8;
        out.push({ t: t++, type: 'answer', ...base, shot: shot + 1, aim: [...aim], face, pull, reach: r() < 0.8, read: { roof: Math.floor(r() * 4), sure: 0 }, said: r() < 0.15 ? 'Good. I would not change it.' : 'A verdict.', lean, leanSaid, ...(r() < 0.7 ? { leanWould: r() < 0.5 ? leanSaid : !leanSaid } : {}) });
      } else if (roll < 0.55) {
        out.push({ t: t++, type: 'ask', ...base, shot: shot + 1, aim: [...aim], face: 'front', pull });
      } else if (roll < 0.8) {
        if (r() < 0.4) aim = aim.map((v) => Math.round((v + (r() * 1.2 - 0.6)) * 10) / 10);
        shot++;
        out.push({ t: t++, type: 'shot', ...base, shot, aim: [...aim], face: pick(['front', 'left']), pull, asks: Math.floor(r() * 5), roof: [0, Math.floor(r() * 8), 12] });
      } else if (roll < 0.83) {
        out.push({ t: t++, type: pick(['end', 'leave']), ...base, shots: shot, roof: Math.floor(r() * 8), cleared: r() < 0.5 });
        break;
      }
    }
  }
  return out;
}

/** The rows the game's own summary shows for a house, built from summarize() the way play.ts formats them. */
function gameRows(x: ReturnType<typeof summarize>[number]): Array<[string, string]> {
  const pct = (n: number, d: number): string => (d ? `${n} of ${d} (${Math.round((100 * n) / d)}%)` : '0 of 0');
  const results = x.results.map((r) => `${r.attempt}: ${r.open ? 'in progress' : r.cleared === null ? 'left' : r.cleared ? 'cleared' : 'not cleared'}, ${r.shots} shot${r.shots === 1 ? '' : 's'}, ${r.roof} roof down`).join('; ');
  return [
    ['Lean answers followed by an aim', String(x.eligible)],
    ['Aim moved the way it said', pct(x.followed, x.eligible)],
    ['Of those, next reading better', pct(x.followedImproved, x.followedRead)],
    ['All followed by an aim, next reading better', pct(x.eligibleImproved, x.eligibleRead)],
    ['No aim after it (behaviour only)', String(x.noNextAim)],
    ['Named no direction (not scored)', String(x.noDirection)],
    ['Next action R / U / S / A / none', `${x.next.R} / ${x.next.U} / ${x.next.S} / ${x.next.A} / ${x.next.none}`],
    ['Asks per shot (median)', x.asksPerShot === null ? 'no shots' : String(x.asksPerShot)],
    ['Corner answers', String(x.corner.length)],
    ['Attempts', results || 'not finished'],
  ];
}

describe('independent scorer (scripts/golf/facilitator/score.mjs) against the game summary', () => {
  it('agrees with summarize() on 3,000 random records, row for row and corner by corner', () => {
    let leanAnswers = 0;
    let followed = 0;
    let corners = 0;
    for (let seed = 1; seed <= 3000; seed++) {
      const entries = randomRecord(seed);
      const game = summarize(entries);
      const mine = score(entries);
      expect(mine.map((h: { house: string }) => h.house), `seed ${seed}`).toEqual(game.map((h) => h.house));
      game.forEach((g, i) => {
        expect(expectedRows(mine[i]), `seed ${seed} ${g.house}`).toEqual(gameRows(g));
        expect(mine[i].corner, `seed ${seed} ${g.house} corners`).toEqual(g.corner.map(({ said: _said, ...c }) => c));
        leanAnswers += g.leanAnswers;
        followed += g.followed;
        corners += g.corner.length;
      });
    }
    // The generator has to exercise the rules, not only agree on empty houses.
    expect(leanAnswers).toBeGreaterThan(3000);
    expect(followed).toBeGreaterThan(300);
    expect(corners).toBeGreaterThan(300);
  });
});

describe('observation sheet against the summary', () => {
  const sheet = readSheet(sheetText);

  it('every Log evidence column is a row of the summary (or the house and condition)', () => {
    const labels = expectedRows(score([{ t: 0, type: 'start', house: 'h6', attempt: 1 }])[0]);
    const { missing } = fillLogRow(sheet.logColumns, labels, 'h6', 'lean');
    expect(sheet.logColumns.length).toBeGreaterThan(5);
    expect(missing).toEqual([]);
  });

  it('the summary matrix adds counts across houses, so the 70% is worked out from "n of d", never averaged', () => {
    const rows = [
      { Condition: 'lean', 'Aim moved the way it said': '1 of 1 (100%)', 'Of those, next reading better': '0 of 1 (0%)', 'No aim after it (behaviour only)': '2' },
      { Condition: 'lean', 'Aim moved the way it said': '3 of 9 (33%)', 'Of those, next reading better': '2 of 3 (67%)', 'No aim after it (behaviour only)': '0' },
      { Condition: 'plain', 'Aim moved the way it said': '0 of 0', 'Of those, next reading better': '0 of 0', 'No aim after it (behaviour only)': '1' },
    ];
    const m = matrixFromSheet(rows);
    expect(m.actionabilityLean).toEqual([4, 10]); // 40%, where averaging the percentages would say 67%
    expect(m.actionabilityPlain).toEqual([0, 0]);
    expect(m.betterLean).toEqual([2, 4]);
    expect(m.noAimAfterLean).toBe(2);
    expect(counts('7 of 12 (58%)')).toEqual([7, 12]);
    expect(counts('n/a')).toBeNull();
  });

  it('the matrix keeps exactly two provisional targets, and every other row is reported with no bar', () => {
    const targets = sheet.matrixRows.filter((r: { status: string }) => r.status === 'provisional target');
    expect(targets.map((r: { bar: string }) => r.bar)).toEqual(['at least 80% of probes', 'at least 70%']);
    for (const r of sheet.matrixRows.filter((x: { status: string }) => x.status !== 'provisional target')) expect(r).toMatchObject({ bar: 'none', status: 'reported' });
  });
});

describe('the game cannot save or send a record', () => {
  /** Every way a page can write a file or reach the network or persistent storage beyond localStorage. */
  const EGRESS = /createObjectURL|\bdownload\s*[:=]|['"]download['"]|navigator\.share|sendBeacon|\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|indexedDB|\bcaches\.|showSaveFilePicker|postMessage\(/;

  it('no source file under src/ uses a file, share, network or database API', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(20);
    const hits = Object.entries(SOURCES).flatMap(([f, text]) => text.split('\n').map((l, i) => [f, i + 1, l] as const).filter(([, , l]) => EGRESS.test(l)));
    expect(hits.map(([f, n, l]) => `${f}:${n}: ${l.trim()}`)).toEqual([]);
  });

  it('the record is kept in memory: playtest.ts never touches storage', () => {
    expect(playtestSource).toMatch(/class PlaytestLog/);
    expect(playtestSource).not.toMatch(/localStorage|sessionStorage|document\.cookie/);
  });
});
