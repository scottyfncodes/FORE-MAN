import { test } from 'vitest';
import { apexBot, humanBot, neverBot, perfectBot, playRound, type Bot } from '../../src/golf/game/dynamite-bots';
import { dynamiteDef, dynamiteSetup, dynamiteStars } from '../../src/golf/game/dynamite';
import { HOUSES, roofTotal } from '../../src/golf/game/houses';

/**
 * `pnpm dynamite`: the four bots down the street. Budgets and pars in game/dynamite.ts are tuned
 * against this table: the human clears house 1 about 85% of the time and house 10 about 40%, the
 * perfect bot always clears with throws to spare, the apex-only bot does clearly worse than the
 * perfect one (which breaks sticks beside the walls), and the bot that never hits fails.
 */
const ROUNDS = Number(process.env.ROUNDS ?? 20);
const ONLY = process.env.HOUSE;
const bots: Bot[] = [perfectBot, humanBot, apexBot, neverBot].filter((b) => !process.env.BOTS || process.env.BOTS.split(',').includes(b.name));
/** What-ifs while tuning: THROWS=30 lifts the budget (with EXPLORE=1, to see how many throws a job really takes), NEED=all asks for the whole roof, BOTTLES=0 takes the gas away. */
const setupFor = (h: (typeof HOUSES)[number], seed: number): ReturnType<typeof dynamiteSetup> => {
  const s = dynamiteSetup(h, seed);
  if (process.env.THROWS) s.throws = Number(process.env.THROWS);
  if (process.env.NEED) s.need = process.env.NEED === 'all' ? roofTotal(h) : Number(process.env.NEED);
  if (process.env.BOTTLES) s.spec = { ...s.spec, tanks: (s.spec.tanks ?? []).slice(0, Number(process.env.BOTTLES)) };
  return s;
};

test('dynamite bots', () => {
  const lines = ['| House | Throws / par | ' + bots.map((b) => `${b.name}: clear, avg throws`).join(' | ') + ' | Human stars | Human hit rate | Round (s) |', '|---|---|' + bots.map(() => '---').join('|') + '|---|---|---|'];
  for (const h of HOUSES) {
    if (ONLY && h.id !== ONLY) continue;
    const d = dynamiteDef(h);
    const cells: string[] = [];
    let stars = 0;
    let hits = 0;
    let throws = 0;
    let secs = 0;
    for (const bot of bots) {
      const n = bot === humanBot ? ROUNDS : bot === neverBot ? 3 : Math.max(4, Math.round(ROUNDS / 3));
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
          throws += r.stats.throws;
          secs += r.seconds;
        }
      }
      if (process.env.EXPLORE) process.stdout.write(`X ${h.id} ${bot.name} ${all.sort((a, b) => a - b).join(' ')}\n`);
      cells.push(`${Math.round((100 * wins) / n)}%, ${wins ? (used / wins).toFixed(1) : '-'}`);
    }
    lines.push(`| ${h.number} ${h.name} | ${d.throws} / ${d.par} | ${cells.join(' | ')} | ${(stars / ROUNDS).toFixed(1)} | ${Math.round((100 * hits) / Math.max(1, throws))}% | ${(secs / ROUNDS).toFixed(0)} |`);
    process.stdout.write(`${lines[lines.length - 1]}\n`);
  }
  process.stdout.write(`\n${lines.join('\n')}\n`);
});
