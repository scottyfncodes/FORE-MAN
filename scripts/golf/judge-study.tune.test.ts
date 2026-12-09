import { appendFileSync } from 'node:fs';
import { test } from 'vitest';
import { HOUSES, houseLevel } from '../../src/golf/game/houses';
import { caddieArea } from '../../src/golf/game/caddie';
import { reachableWeakPoints, shotAt } from '../../src/golf/game/solve';
import { Session } from '../../src/golf/sim/session';
import { ASKS, CONFIGS, TAPS, grid, play, read, rng, sections, settle } from './players';

// Shot-level study of the judging caddie (`pnpm judge-study`): every shot of every player, as JSON
// lines in OUT, on the same seeds as `pnpm compare`. Per shot: the house before it (roof down, shots
// left), the spots the caddie's search knows and the best one's area, the most roof any aim on the
// front-wall grid reads and how many of its 28 aims read as much as the best spot (what a player who only lines up shots there could ever find), what the
// player lined up and what Inspect read for it, and what came down.
test('judge-study', () => {
  const ids = (process.env.HOUSES ?? 'h6,h7,h8,h9,h10').split(',');
  const N = Number(process.env.N ?? 8);
  /** FROM=n starts at seed n: held-out seeds, the same seeding as compare. */
  const FROM = Number(process.env.FROM ?? 0);
  const only = process.env.PLAYERS?.split(',');
  const out = process.env.OUT ?? 'judge-study.jsonl';
  for (const id of ids) {
    const h = HOUSES.find((q) => q.id === id)!;
    for (const name of Object.keys(CONFIGS).filter((n) => !only || only.includes(n))) {
      for (let n = FROM; n < FROM + N; n++) {
        const r = rng(n * 131 + 7);
        const s = new Session(houseLevel(h), 7, { fastResolve: true });
        const state = { stuck: 0 };
        while (s.shotsLeft > 0 && !s.completed) {
          const w = s.world;
          const [down] = sections(s);
          const left = s.shotsLeft;
          const spots = reachableWeakPoints(w, 12, s.mods());
          const best = spots[0];
          const a = best ? caddieArea(w, best) : null;
          let gridMax = 0;
          let gridHits = 0;
          for (const t of process.env.NOGRID ? [] : grid(s)) {
            const g = read(s, t, 1).roof;
            gridMax = Math.max(gridMax, g);
            if (best && best.roof && g >= best.roof) gridHits++;
          }
          ASKS.n = 0;
          const t = play(s, h, name, r, state);
          const v = read(s, t, t.pull);
          s.fire(shotAt(w, 'standard', t, t.pull, s.mods()).shot);
          settle(s);
          const gain = sections(s)[0] - down;
          state.stuck = gain > 0 ? 0 : state.stuck + 1;
          const rec = {
            house: id, player: name, run: n, shot: s.shotsUsed, down, need: h.roof - down, left,
            best: best ? { roof: best.roof, sure: best.roofSure, wall: a!.wall, across: a!.across, up: a!.up } : null,
            spots: spots.map((p) => [p.roof, p.roofSure]), gridMax, gridHits,
            aim: { x: +t.x.toFixed(2), y: +t.y.toFixed(2), z: +t.z.toFixed(2), pull: +t.pull.toFixed(2) },
            read: { roof: v.roof, chained: v.roofChained, masonry: v.roofMasonry, hit: v.hit }, gain, asks: ASKS.n,
            done: s.completed,
          };
          appendFileSync(out, JSON.stringify(rec) + '\n');
        }
      }
    }
  }
  console.log(`taps ${TAPS.n}, ${TAPS.edge} off the screen, ${TAPS.none} met nothing`);
}, 7_200_000);
