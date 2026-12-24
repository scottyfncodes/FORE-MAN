import { test } from 'vitest';
import { humanBot, perfectBot, playStreet, sloppyBot, tapBot, type Bot } from '../../src/golf/game/dynamite-bots';
import { newDailyRound, newStreetRound } from '../../src/golf/game/round';

/**
 * `pnpm round`: the bots play whole rounds of the street, one bag of sticks each. BAG in
 * game/round.ts is set against this: a first-timer should get a few houses in, somebody tapping in
 * time should see most of the street, and a careful flicker should finish under par with a scare on the way.
 */
const N = Number(process.env.ROUNDS ?? 6);
const bots: Bot[] = [perfectBot, humanBot, tapBot, sloppyBot].filter((b) => !process.env.BOTS || process.env.BOTS.split(',').includes(b.name));

test.concurrent.each(bots.map((b) => [b.name, b] as const))('%s', async (name, bot) => {
  for (const kind of ['street', 'daily'] as const) {
    const rs = Array.from({ length: N }, (_, i) => playStreet(kind === 'street' ? newStreetRound(500 + i * 7919) : newDailyRound(`2026-12-${10 + i}`), bot, 7 + i));
    process.stdout.write(`${kind} ${name}: ${rs.map((r) => `${r.houses}h ${r.toPar > 0 ? '+' : ''}${r.toPar} low ${r.lowest}`).join(' | ')} | ${Math.round(rs.reduce((s, r) => s + r.seconds, 0) / N)} s\n`);
  }
});
