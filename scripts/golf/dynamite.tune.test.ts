import { test } from 'vitest';
import { humanBot, neverBot, perfectBot, playRound, sloppyBot, tapBot, type Bot } from '../../src/golf/game/dynamite-bots';
import { dynamiteDef, dynamiteSetup, dynamiteStars } from '../../src/golf/game/dynamite';
import { HOUSES } from '../../src/golf/game/houses';

/**
 * `pnpm dynamite`: the bots down the street. Budgets, pars and targets in game/dynamite.ts are tuned
 * against this table: a good swing should reliably make a good outcome, so the careful human (who
 * flicks at the weak points) clears nearly every round and stars are where the challenge is; the
 * perfect bot clears every house under par; a tapper who never aims clears the first house and
 * little after it, because past it the job wants a clean hit on a weak point; a sloppy
 * first-timer rarely clears; and the bot that never hits fails.
 */
const ROUNDS = Number(process.env.ROUNDS ?? 20);
const ONLY = process.env.HOUSE;
const bots: Bot[] = [perfectBot, humanBot, tapBot, sloppyBot, neverBot].filter((b) => !process.env.BOTS || process.env.BOTS.split(',').includes(b.name));
/** What-ifs while tuning: THROWS=30 lifts the budget (with EXPLORE=1, to see how many throws a job really takes), TARGET=0.5 changes the job. */
const setupFor = (h: (typeof HOUSES)[number], seed: number): ReturnType<typeof dynamiteSetup> => {
  const s = dynamiteSetup(h, seed);
  if (process.env.THROWS) s.throws = Number(process.env.THROWS);
  if (process.env.TARGET) s.target = Number(process.env.TARGET);
  return s;
};

test('dynamite bots', () => {
  const lines = ['| House | Throws / par / target | ' + bots.map((b) => `${b.name}: clear, avg throws`).join(' | ') + ' | Human stars | Human perfect | Human inside | Round (s) |', '|---|---|' + bots.map(() => '---').join('|') + '|---|---|---|---|'];
  for (const h of HOUSES) {
    if (ONLY && h.id !== ONLY) continue;
    const d = dynamiteDef(h);
    const cells: string[] = [];
    let stars = 0;
    let perfect = 0;
    let inside = 0;
    let hits = 0;
    let secs = 0;
    for (const bot of bots) {
      const n = bot === humanBot ? ROUNDS : bot === neverBot ? 3 : Math.max(4, Math.round(ROUNDS / 2));
      let wins = 0;
      let used = 0;
      const all: number[] = [];
      for (let i = 0; i < n; i++) {
        const r = playRound(setupFor(h, 1000 + i * 7919), bot, 77 + i);
        all.push(r.win ? r.used : 99);
        if (r.win) {
          wins++;
          used += r.used;
          if (bot === humanBot) stars += dynamiteStars(h, r.used);
        }
        if (bot === humanBot) {
          hits += r.stats.hits;
          perfect += r.stats.perfect;
          inside += r.stats.inside;
          secs += r.seconds;
        }
      }
      if (process.env.EXPLORE) process.stdout.write(`X ${h.id} ${bot.name} ${all.sort((a, b) => a - b).join(' ')}\n`);
      cells.push(`${Math.round((100 * wins) / n)}%, ${wins ? (used / wins).toFixed(1) : '-'}`);
    }
    lines.push(`| ${h.number} ${h.name} | ${d.throws} / ${d.par} / ${Math.round(d.target * 100)}% | ${cells.join(' | ')} | ${(stars / ROUNDS).toFixed(1)} | ${Math.round((100 * perfect) / Math.max(1, hits))}% | ${Math.round((100 * inside) / Math.max(1, hits))}% | ${(secs / ROUNDS).toFixed(0)} |`);
    process.stdout.write(`${lines[lines.length - 1]}\n`);
  }
  process.stdout.write(`\n${lines.join('\n')}\n`);
});
