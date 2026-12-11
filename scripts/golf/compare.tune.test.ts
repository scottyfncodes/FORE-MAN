import PAR from '../../tests/golf-par.json';
import { test } from 'vitest';
import { HOUSES, houseLevel } from '../../src/golf/game/houses';
import { reachableWeakPoints, shotAt } from '../../src/golf/game/solve';
import { Session } from '../../src/golf/sim/session';
import { HUMAN_SIGMA, TAPS, bottle, humanRun, play, rng, sections, settle, tap } from './players';

// Before/after numbers for the structural-readability work (`pnpm compare`):
//   par:     the recorded par line replayed; per shot, roof sections down / total and the roof share.
//   hint:    a player who only ever shoots the spot the game points at (then a gas bottle), dead on.
//   novice:  N seeded runs of the same player, a little off target and at any pull from 60%.
//   players: N seeded runs of named players (scripts/golf/players.ts, CONFIGS), on what the game
//            shows them; PLAYERS picks them. By default:
//     follow   does what the caddie says and nothing else: the yellow where it points (a lit part,
//              pull 85 to 100%), somewhere in the area it names where it explains; where it judges,
//              lines up a shot at random, and up to three times moves anywhere the way the judge
//              leans and asks again, then takes the one it rates best.
//     heed     a follower who also does what the caddie's words ask: where it explains, sweeps the
//              area it names with Inspect (3 x 3) and takes the most roof; where it judges, steps
//              1.2 m the way the judge leans, up to six asks, until it says it would not change it.
//              Both escalate as the game does: two shots in a row with no roof down, and where it
//              explains, the caddie names its surest spot.
//     (esc2)   the same two as 6079ced played them: no lean, the judge names an area when stuck.
//     (fade)   the same two before any escalation (0667b63): the judge only judges, three or six
//              shots lined up at random.
//     (old)    the follower with the caddie pointing on every house, as before the fade.
//     scan     no caddie: sweeps a 7 x 4 grid of the front wall with Inspect, takes the most roof.
//     blind    no help at all: a random point on the same grid, pull 85 to 100%.
//     human    reads the house as well as the par bot, aims off for the wind as it does, and lets go
//              off the beat by a normal timing error (HUMAN_SIGMA ms, default 60): most shots pure,
//              the rest hook or slice. A house it fails more than half the time needs another shot.
//   TRACE=1 prints each run's roof gains per shot.
// hint and novice aim at the caddie's own spot on every house: the forecast's ceiling, not a player.
// Every aim but par's is tapped: the screen point that shows it, through the game's own camera and
// ray (players.ts, tap). NOTAP=1 aims at the world points themselves, as before.
// Written to run against older versions too (the pointed-at spot was a bare part id there).
/** The spot the game points at first, as a part id. */
const spot = (s: Session): number | undefined => {
  const lit = reachableWeakPoints(s.world, 1) as unknown as Array<number | { part: number }>;
  const first = lit[0];
  return first === undefined ? bottle(s)?.id : typeof first === 'number' ? first : first.part;
};

test('compare', () => {
  const ids = (process.env.HOUSES ?? HOUSES.map((h) => h.id).join(',')).split(',');
  const N = Number(process.env.N ?? 12);
  const totals: Record<string, [number, number, number]> = {};
  for (const id of ids) {
    const h = HOUSES.find((q) => q.id === id)!;
    const out: string[] = [];
    {
      const s = new Session(houseLevel(h), 7, { fastResolve: true });
      const line: string[] = [];
      for (const [x, y, z] of (PAR as Record<string, number[][]>)[id] ?? []) {
        if (s.completed) break;
        s.fire(shotAt(s.world, 'standard', { x, y, z }, 1, s.mods(), 0).shot);
        settle(s);
        const [d, a] = sections(s);
        line.push(`${d}/${a}`);
      }
      out.push(`par[${s.completed ? `done in ${s.shotsUsed}` : 'NOT done'}] ${line.join(' ')}`);
    }
    {
      const s = new Session(houseLevel(h), 7, { fastResolve: true });
      while (s.shotsLeft > 0 && !s.completed) {
        const p = s.world.parts[spot(s) ?? 0]!;
        s.fire(shotAt(s.world, 'standard', tap(s, { x: p.x, y: p.y, z: p.z }), 1, s.mods()).shot);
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
          s.fire(shotAt(w, 'standard', tap(s, { x: p.x + (r() - 0.5) * 0.8, y: p.y + (r() - 0.5) * 0.6, z: p.z }), 0.6 + r() * 0.4, s.mods()).shot);
          settle(s);
        }
        if (s.completed) wins++;
        fin.push(sections(s)[0]);
      }
      fin.sort((a, b) => a - b);
      out.push(`novice ${wins}/${N} median sections ${fin[Math.floor(N / 2)]}`);
    }
    const only = process.env.PLAYERS?.split(',') ?? ['human', 'follow', 'heed', 'follow(esc2)', 'heed(esc2)', 'follow(fade)', 'heed(fade)', 'follow(old)', 'scan', 'blind'];
    for (const name of only) {
      if (name === 'human') {
        let wins = 0;
        let pure = 0;
        let shots = 0;
        const used: number[] = [];
        // Given two shots more than the budget, to see how many it would have needed.
        const cap = h.shots + 2;
        for (let n = 0; n < N; n++) {
          const { session: s, strikes } = humanRun(h, rng(n * 7919 + 101), cap);
          if (s.completed) { wins++; used.push(s.shotsUsed); }
          pure += strikes.filter((k) => Math.abs(k) <= 0.14).length;
          shots += strikes.length;
          if (process.env.TRACE) console.log(`  ${id} human #${n}: ${s.completed ? `done in ${s.shotsUsed}` : 'FAIL'} strikes ${strikes.map((k) => k.toFixed(2)).join(',')}`);
        }
        const within = (k: number): number => used.filter((u) => u <= k).length;
        const inBudget = within(h.shots);
        const row = (totals.human ??= [0, 0, 0]);
        row[0] += inBudget; row[1] += N; row[2] += used.filter((u) => u < h.par).length;
        const verdict = inBudget * 2 < N ? ' FAILS MORE THAN HALF: add a shot' : '';
        const by = Array.from({ length: cap - h.par + 1 }, (_, i) => `${h.par + i}:${within(h.par + i)}`).join(' ');
        out.push(`human(${HUMAN_SIGMA}ms) ${inBudget}/${N} cleared in the budget of ${h.shots} (cleared within k shots: ${by}; ${wins - inBudget} only past it), ${Math.round((pure / Math.max(1, shots)) * 100)}% pure${verdict}`);
        continue;
      }
      const runs = name === 'scan' ? 1 : N;
      let wins = 0;
      let under = 0;
      for (let n = 0; n < runs; n++) {
        const r = rng(n * 131 + 7);
        const s = new Session(houseLevel(h), 7, { fastResolve: true });
        const state = { stuck: 0 };
        const gains: number[] = [];
        while (s.shotsLeft > 0 && !s.completed) {
          const t = play(s, h, name, r, state);
          const before = sections(s)[0];
          s.fire(shotAt(s.world, 'standard', t, t.pull, s.mods()).shot);
          settle(s);
          state.stuck = sections(s)[0] > before ? 0 : state.stuck + 1;
          gains.push(sections(s)[0] - before);
        }
        if (process.env.TRACE) console.log(`  ${id} ${name} #${n}: ${s.completed ? 'done' : 'FAIL'} gains ${gains.join(',')}`);
        if (s.completed) { wins++; if (s.shotsUsed < h.par) under++; }
      }
      const row = (totals[name] ??= [0, 0, 0]);
      row[0] += wins; row[1] += runs; row[2] += under;
      out.push(`${name} ${wins}/${runs}${under ? ` (${under} under par)` : ''}`);
    }
    console.log(`${id}: ${out.join(' | ')}`);
  }
  console.log(`taps ${TAPS.n}, ${TAPS.edge} pulled in from off the screen, ${TAPS.none} met nothing${process.env.NOTAP ? ' (NOTAP: aims are world points)' : ''}`);
  console.log(`players, all houses: ${Object.entries(totals).map(([k, [w, n, u]]) => `${k} ${w}/${n} cleared, ${u} under par`).join(' | ')}`);
}, 3_600_000);
