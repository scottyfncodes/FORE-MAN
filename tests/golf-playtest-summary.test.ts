import { describe, expect, it } from 'vitest';
import { leanWords, type Lean } from '../src/golf/game/caddie';
import { summarize } from '../src/golf/ui/playtest';

type E = { t: number; type: string } & Record<string, unknown>;

/** A small record for one attempt at h6, built the way play.ts writes it. */
function record(judge: 'lean' | 'plain', steps: Array<Record<string, unknown> & { type: string }>): E[] {
  const base = { house: 'h6', attempt: 1 };
  const out: E[] = [{ t: 0, type: 'start', ...base, caddie: 'judge', judge }];
  steps.forEach((s, i) => out.push({ t: i + 1, ...base, ...s }));
  return out;
}
const ask = (aim: number[], pull = 0.85, face = 'front') => ({ type: 'ask', aim, pull, face });
const shot = (aim: number[], asks = 1, pull = 0.85, face = 'front') => ({ type: 'shot', aim, pull, face, asks });
const answer = (aim: number[], lean: Record<string, unknown> | null, o: Record<string, unknown> = {}) => ({
  type: 'answer',
  aim,
  pull: 0.85,
  reach: true,
  read: { roof: 0, sure: 0 },
  said: 'A verdict.',
  lean,
  leanSaid: true,
  leanWould: true,
  ...o,
});
const front = (across: number, up: number, extra: Record<string, unknown> = {}) => ({ wall: null, on: 'front', across, up, ...extra });
const one = (steps: Parameters<typeof record>[1], judge: 'lean' | 'plain' = 'lean') => summarize(record(judge, steps))[0]!;

describe('playtest summary: actionability (the 70% target)', () => {
  it('counts a next aim that moves 0.3 m or more the way it said along each axis named', () => {
    const s = one([ask([0, 1, 0]), answer([0, 1, 0], front(1, -1)), ask([0.3, 0.7, 0]), answer([0.3, 0.7, 0], null, { leanSaid: false, leanWould: false, read: { roof: 2, sure: 0 } })]);
    expect(s).toMatchObject({ leanAnswers: 1, eligible: 1, followed: 1, followedRead: 1, followedImproved: 1 });
  });

  it('does not count a move along only one of two axes named, or a move short of 0.3 m', () => {
    expect(one([answer([0, 1, 0], front(1, -1)), ask([0.5, 1, 0])])).toMatchObject({ eligible: 1, followed: 0 });
    expect(one([answer([0, 1, 0], front(1, 0)), ask([0.29, 1, 0])])).toMatchObject({ eligible: 1, followed: 0 });
    expect(one([answer([0, 1, 0], front(-1, 0)), ask([0.5, 1, 0])])).toMatchObject({ eligible: 1, followed: 0 });
  });

  it('a short shot names no height, so only the way across is scored', () => {
    expect(one([answer([0, 1, 0], front(1, -1), { reach: false }), ask([0.4, 1, 0])])).toMatchObject({ eligible: 1, followed: 1 });
  });

  it('on a side wall, "further back" is toward the back of the house', () => {
    const side = { wall: null, on: 'right', across: 1, up: 0 };
    expect(one([answer([2, 1, -1], side), ask([2, 1, -1.4], 0.85, 'right')])).toMatchObject({ followed: 1 });
    expect(one([answer([2, 1, -1], side), ask([2, 1, -0.6], 0.85, 'right')])).toMatchObject({ followed: 0 });
  });

  it('"Wrong wall": following means the next aim is on the named wall', () => {
    const wrong = { wall: 'front', on: 'left', across: 0, up: 0 };
    expect(one([answer([-2, 1, -1], wrong), ask([0, 1, 0], 0.85, 'front')])).toMatchObject({ eligible: 1, followed: 1 });
    expect(one([answer([-2, 1, -1], wrong), ask([-2, 1, -2], 0.85, 'left')])).toMatchObject({ eligible: 1, followed: 0 });
  });

  it('an answer with no aim after it is left out of the 70% and reported as behaviour', () => {
    const s = one([answer([0, 1, 0], front(1, 0)), { type: 'end', shots: 3, roof: 4, cleared: false }]);
    expect(s).toMatchObject({ leanAnswers: 1, eligible: 0, noNextAim: 1, next: { none: 1 } });
  });

  it('"You are close." names no direction: counted, not scored for following', () => {
    expect(one([answer([0, 1, 0], front(0, 0)), ask([1, 1, 0])])).toMatchObject({ leanAnswers: 1, noDirection: 1, eligible: 0 });
  });

  it('the next reading is the one on that aim, before any shot', () => {
    const s = one([answer([0, 1, 0], front(1, 0)), shot([0.5, 1, 0]), ask([0.5, 1, 0]), answer([0.5, 1, 0], null, { leanSaid: false, leanWould: false, read: { roof: 5, sure: 0 } })]);
    expect(s).toMatchObject({ eligible: 1, followed: 1, followedRead: 0, eligibleRead: 0 });
  });

  it('a kept shot counts as a better reading', () => {
    const s = one([answer([0, 1, 0], front(1, 0)), ask([0.4, 1, 0]), answer([0.4, 1, 0], front(0, 0), { said: 'Good. I would not change it.', leanSaid: false, leanWould: false })]);
    expect(s).toMatchObject({ followedRead: 1, followedImproved: 1 });
  });
});

describe('playtest summary: the plain condition', () => {
  it('scores the lean the caddie would have given, and only where its words would have carried it', () => {
    const plain = (would: boolean) => answer([0, 1, 0], front(1, 0), { leanSaid: false, leanWould: would });
    expect(one([plain(true), ask([0.4, 1, 0])], 'plain')).toMatchObject({ leanAnswers: 1, eligible: 1, followed: 1 });
    expect(one([plain(false), ask([0.4, 1, 0])], 'plain')).toMatchObject({ leanAnswers: 0, eligible: 0 });
  });
});

describe('playtest summary: behaviour and the rest', () => {
  it('sorts what came next: re-aimed, changed only the pull, shot as lined up, asked again', () => {
    const s = one([
      answer([0, 1, 0], front(1, 0)),
      ask([0, 1, 0]), // asked again, nothing changed
      answer([0, 1, 0], front(1, 0)),
      ask([0, 1, 0], 1), // the pull only
      answer([0, 1, 0], front(1, 0), { pull: 1 }),
      shot([0, 1, 0], 3, 1), // shot as lined up
      ask([1, 1, 0]),
      answer([1, 1, 0], front(-1, 0)),
      ask([0, 1, 0]), // re-aimed
    ]);
    expect(s.next).toEqual({ R: 1, U: 1, S: 1, A: 1, none: 0 });
  });

  it('follows a corner verdict to the corner, and says when the player stops there still too high', () => {
    const corner = (across: number, up: number) => front(across, up, { corner: 'right' });
    const s = one([answer([-2, 1, 0], corner(1, -1), { said: 'Try the right corner, and lower.' }), ask([2.5, 1.5, 0]), answer([2.5, 1.5, 0], corner(0, -1), { said: 'Try lower.' })]);
    expect(s.corner[0]).toMatchObject({ said: 'Try the right corner, and lower.', toward: true, reached: true, stillHigh: true, stillLow: false });
    expect(s.corner[1]).toMatchObject({ toward: null, reached: null });
  });

  it('gives the median asks per shot and each attempt\'s result', () => {
    const s = one([shot([0, 1, 0], 1), shot([0, 1, 0], 4), shot([0, 1, 0], 2), shot([0, 1, 0], 6), { type: 'end', shots: 4, roof: 7, cleared: true }]);
    expect(s).toMatchObject({ shots: 4, asksPerShot: 3, results: [{ attempt: 1, cleared: true, shots: 4, roof: 7, open: false }] });
  });

  it('shows an attempt stopped by the time limit, still going, with its shots and roof so far', () => {
    const e = record('lean', [shot([0, 1, 0]), { type: 'end', shots: 1, roof: 2, cleared: false }]);
    e.push({ t: 50, type: 'start', house: 'h6', attempt: 2 }, { t: 51, type: 'shot', house: 'h6', attempt: 2, shot: 1, aim: [0, 1, 0], asks: 0, roof: [0, 3, 12] }, { t: 52, type: 'shot', house: 'h6', attempt: 2, shot: 2, aim: [0, 1, 0], asks: 2, roof: [3, 5, 12] });
    expect(summarize(e)[0]!.results).toEqual([
      { attempt: 1, cleared: false, shots: 1, roof: 2, open: false },
      { attempt: 2, cleared: null, shots: 2, roof: 5, open: true },
    ]);
    // Left for the houses list: no longer in progress.
    e.push({ t: 53, type: 'leave', house: 'h6', attempt: 2, shots: 2, roof: 5 });
    expect(summarize(e)[0]!.results[1]).toEqual({ attempt: 2, cleared: null, shots: 2, roof: 5, open: false });
  });
});

/** The four scoring rules approved for the 70% (docs/usability/judge-playtest/README.md, Scoring). */
describe('playtest summary: the approved scoring rules', () => {
  const dirs = [-1, 0, 1] as const;

  it('rule 1: exactly the answers that say "You are close." are left out of the 70% denominator', () => {
    // Every lean the caddie can give, in the words it would say them (judgeLine: a short shot drops
    // the height, and says nothing when only the height was left).
    for (const wall of [null, 'front', 'left'] as const)
      for (const on of ['front', 'right'] as const)
        for (const corner of [undefined, 'right'] as const)
          for (const across of dirs)
            for (const up of dirs)
              for (const reach of [true, false]) {
                if (corner && on !== 'front') continue;
                const l = { wall, on, across, up, ...(corner ? { corner } : {}) } as Lean;
                const spoken = reach ? l : { ...l, up: 0 as const };
                const carried = reach || !!l.wall || !!l.across;
                const words = carried ? leanWords(spoken) : '';
                for (const judge of ['lean', 'plain'] as const) {
                  const said = judge === 'lean' ? { leanSaid: carried, leanWould: carried } : { leanSaid: false, leanWould: carried };
                  const s = one([answer([0, 1, 0], { ...l }, { reach, said: `A verdict. ${words}`, ...said }), ask([1, 2, 1], 0.85, 'back')], judge);
                  const tag = `${JSON.stringify(l)} reach ${reach} ${judge}`;
                  expect(s.leanAnswers, tag).toBe(carried ? 1 : 0);
                  expect(s.noDirection, tag).toBe(words === 'You are close.' ? 1 : 0);
                  expect(s.eligible, tag).toBe(carried && words !== 'You are close.' ? 1 : 0);
                }
              }
  });

  it('rule 1: "You are close." stays out of the plain condition\'s 70% as well', () => {
    expect(one([answer([0, 1, 0], front(0, 0), { leanSaid: false, leanWould: true }), ask([1, 1, 0])], 'plain')).toMatchObject({ leanAnswers: 1, noDirection: 1, eligible: 0 });
  });

  it('rule 2: any aim change is a re-aim, however small, whichever way, and with the pull changed too', () => {
    const next = (to: number[], o: { pull?: number; shoot?: boolean } = {}) => one([answer([0, 1, 0], front(1, 0)), o.shoot ? shot(to, 1, o.pull) : ask(to, o.pull)]).next;
    expect(next([0.01, 1, 0])).toMatchObject({ R: 1 });
    expect(next([0, 1, 0.01])).toMatchObject({ R: 1 });
    expect(next([-2, 1, 0])).toMatchObject({ R: 1 });
    expect(next([0.5, 1, 0], { pull: 1 })).toMatchObject({ R: 1, U: 0 });
    expect(next([0.5, 1, 0], { shoot: true })).toMatchObject({ R: 1, S: 0 });
    // A re-aim that does not follow the lean is still a re-aim; following is scored separately.
    const s = one([answer([0, 1, 0], front(1, 0)), ask([0.1, 1, 0])]);
    expect(s).toMatchObject({ next: { R: 1 }, eligible: 1, followed: 0 });
  });

  it('rule 3: the next reading has to come before the next shot', () => {
    const later = { leanSaid: false, leanWould: false, read: { roof: 9, sure: 0 } };
    // Re-aimed and shot without asking: no next reading, even with one later on the attempt.
    expect(one([answer([0, 1, 0], front(1, 0)), shot([0.5, 1, 0]), ask([0.5, 1, 0]), answer([0.5, 1, 0], null, later)])).toMatchObject({ followed: 1, eligibleRead: 0, followedRead: 0 });
    // Asked on the new aim, then shot: that reading counts, and the one after the shot does not.
    const s = one([answer([0, 1, 0], front(1, 0)), ask([0.5, 1, 0]), answer([0.5, 1, 0], null, { leanSaid: false, leanWould: false, read: { roof: 0, sure: 0 } }), shot([0.5, 1, 0]), ask([0.5, 1, 0]), answer([0.5, 1, 0], null, later)]);
    expect(s).toMatchObject({ followed: 1, followedRead: 1, followedImproved: 0, eligibleRead: 1, eligibleImproved: 0 });
    // A reading on the next attempt is not this one's.
    const e = record('lean', [answer([0, 1, 0], front(1, 0)), ask([0.5, 1, 0]), { type: 'leave', shots: 1, roof: 0 }]);
    e.push({ t: 99, type: 'start', house: 'h6', attempt: 2 }, { t: 100, house: 'h6', attempt: 2, ...answer([0.5, 1, 0], null, later) });
    expect(summarize(e)[0]).toMatchObject({ eligible: 1, eligibleRead: 0 });
  });

  it('rule 4: moving toward a corner is measured side to side only', () => {
    const corner = (across: number, up: number) => front(across, up, { corner: 'right' });
    const said = { said: 'Try the right corner, and lower.' };
    const go = (to: number[]) => one([answer([-2, 1, 0], corner(1, -1), said), ask(to)]);
    // Across only: toward the corner, though not followed for the 70% (it also said lower).
    expect(go([-1.5, 1, 0])).toMatchObject({ corner: [{ toward: true }], followed: 0 });
    // Down only, or toward the front or back: not toward it.
    expect(go([-2, 0.2, 0])).toMatchObject({ corner: [{ toward: false }], followed: 0 });
    expect(go([-2, 1, -2])).toMatchObject({ corner: [{ toward: false }] });
    // Across and down: toward it, and followed.
    expect(go([-1.5, 0.6, 0])).toMatchObject({ corner: [{ toward: true }], followed: 1 });
    // The left corner is the other way, and short of 0.3 m across is not toward it.
    const left = one([answer([2, 1, 0], front(-1, 0, { corner: 'left' }), { said: 'Try the left corner.' }), ask([1.75, 1, 0])]);
    expect(left.corner[0]).toMatchObject({ toward: false });
  });
});
