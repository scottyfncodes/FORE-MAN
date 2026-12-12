import { test } from 'vitest';
import { HOUSES, roofTotal } from '../../src/golf/game/houses';
import { dynamiteSetup } from '../../src/golf/game/dynamite';
import { DynamiteRound } from '../../src/golf/sim/dynamite-round';
import { perfectBot, apexBot, humanBot, type Bot, type Plan } from '../../src/golf/game/dynamite-bots';
import { driveTime } from '../../src/golf/sim/dynamite';
import { Rng } from '../../src/golf/sim/math';
function reach(h: any, bot: Bot, seed: number, bs: number): number[] {
  const total = roofTotal(h);
  const round = new DynamiteRound({ ...dynamiteSetup(h, seed), need: 99, throws: 16 });
  const rng = new Rng(bs);
  const at: number[] = new Array(total + 1).fill(99);
  let plan: Plan | null = null;
  for (let g = 0; g < 120 * 200 && !round.over; g++) {
    round.step();
    for (const e of round.drain().round) if (e.t === 'throw') plan = bot.plan(round, rng);
    const d = round.roof.down;
    for (let k = 1; k <= d; k++) if (at[k] === 99) at[k] = round.thrown;
    const s = round.current[0];
    if (plan && s && round.canSwing && s.age >= plan.meet - driveTime(plan.power) + (plan.late ?? 0)) { round.swing(plan.x, plan.y, plan.power); plan = null; }
  }
  return at;
}
test('reach', () => {
  for (const id of (process.env.HOUSE ?? 'h1').split(',')) {
    const h = HOUSES.find((x) => x.id === id)!;
    const total = roofTotal(h);
    for (const [bot, n] of [[perfectBot, 8], [humanBot, 16], [apexBot, 6]] as Array<[Bot, number]>) {
      const runs: number[][] = [];
      for (let i = 0; i < n; i++) runs.push(reach(h, bot, 1000 + i * 7919, 77 + i));
      let line = `R ${id} ${bot.name.padEnd(9)}`;
      for (let k = 1; k <= total; k++) {
        const v = runs.map((r) => r[k]).sort((a, b) => a - b);
        line += ` k${k}: ${v[Math.floor(n / 2)]}/${v[Math.floor(n * 0.8)]}/${v[n - 1]}`;
      }
      process.stdout.write(line + '\n');
    }
  }
});
