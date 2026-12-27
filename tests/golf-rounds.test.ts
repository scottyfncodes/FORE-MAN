import { describe, expect, it } from 'vitest';
import type { StorageLike } from '../src/game/save';
import { DAILY_HOLES, cardHole, dailyHoles, holeInPlay, limitOf, newRound, normalizeDamage, normalizeGolfRound, parFor, roundOver, roundToPar, scoreName, strokesOf, untouched } from '../src/golf/game/course';
import { COURSES, HOLES, courseOf, getCourse, getHole } from '../src/golf/game/holes';
import { GolfStore, normalizeGolfSave } from '../src/golf/save';

class Mem implements StorageLike {
  map = new Map<string, string>();
  getItem = (k: string): string | null => this.map.get(k) ?? null;
  setItem = (k: string, v: string): void => void this.map.set(k, v);
  removeItem = (k: string): void => void this.map.delete(k);
}
const parOf = (id: string): number => getHole(id)!.par;

describe('scores', () => {
  it('are called what golf calls them', () => {
    expect([scoreName(1, 4), scoreName(2, 4), scoreName(3, 4), scoreName(4, 4), scoreName(5, 4), scoreName(6, 4), scoreName(7, 4)]).toEqual(['HOLE IN ONE', 'EAGLE', 'BIRDIE', 'PAR', 'BOGEY', 'DOUBLE BOGEY', 'TRIPLE BOGEY']);
    expect(scoreName(2, 5)).toBe('ALBATROSS');
    // An ace is an ace, whatever it is to par; a house still up at the limit is not a score.
    expect(scoreName(1, 3)).toBe('HOLE IN ONE');
    expect(scoreName(8, 4, true)).toBe('PICKED UP');
  });
});

describe('a round', () => {
  it('walks the course hole by hole and adds up the strokes', () => {
    const r = newRound('short');
    expect(untouched(r)).toBe(true);
    expect(holeInPlay(r)?.id).toBe('s1');
    cardHole(r, parOf('s1') - 1, false);
    expect([roundToPar(r), holeInPlay(r)?.id]).toEqual([-1, 's2']);
    cardHole(r, limitOf(getHole('s2')!), true);
    expect(roundToPar(r)).toBe(-1 + parOf('s2'));
    cardHole(r, parOf('s3'), false);
    expect(roundOver(r)).toBe(true);
    expect(holeInPlay(r)).toBeUndefined();
    expect(strokesOf(r)).toBe(parFor(r.holes) + roundToPar(r));
  });

  it('of the day is three different houses, the same for everybody, short to long, and changes with the day', () => {
    const a = dailyHoles('2026-12-24');
    expect(dailyHoles('2026-12-24')).toEqual(a);
    expect(new Set(a).size).toBe(DAILY_HOLES);
    const days = Array.from({ length: 14 }, (_, i) => dailyHoles(`2027-02-${10 + i}`));
    expect(new Set(days.map(String)).size).toBeGreaterThan(8);
    for (const d of days) {
      expect(d.map(parOf)).toEqual(d.map(parOf).sort((x, y) => x - y));
      for (const id of d) expect(courseOf(id).id).not.toBe('short');
    }
  });
});

describe('the clubhouse book', () => {
  const day = '2026-12-24';

  it('keeps a round in the middle of a hole, damage and all', () => {
    const mem = new Mem();
    const s = new GolfStore(mem);
    const r = s.teeOff('street');
    s.cardGolf(r, 2, false);
    r.strokes = 2;
    r.damage = { gone: [4, 9], worn: [[12, 0.5]] };
    s.save();
    const back = new GolfStore(mem).golfRound('street')!;
    expect(back).toEqual(r);
    expect(holeInPlay(back)?.id).toBe('t2');
  });

  it('keeps the best card on a course, the best score on each hole and every ace', () => {
    const s = new GolfStore(new Mem());
    const play = (scores: number[]): ReturnType<typeof s.cardGolf> => {
      const r = s.teeOff('short');
      return scores.map((n, i) => (s.holedOut(getHole(r.holes[i]!)!, n), s.cardGolf(r, n, false))).at(-1)!;
    };
    expect(play([3, 3, 3])).toMatchObject({ over: true, best: true, before: null });
    expect(play([4, 1, 5])).toMatchObject({ best: false });
    expect(play([2, 3, 3])).toMatchObject({ best: true, before: { strokes: 9 } });
    expect(s.golfBest('short')).toEqual({ strokes: 8, card: [2, 3, 3] });
    expect(s.data.golf.holes).toEqual({ s1: 2, s2: 1, s3: 3 });
    expect(s.data.golf.aces).toBe(1);
    expect(s.golfRound('short')).toBeUndefined();
    expect(s.holedOut(getHole('s1')!, 3)).toEqual({ best: false, before: 2 });
  });

  it('starts the daily afresh each day, best and all', () => {
    const s = new GolfStore(new Mem());
    const r = s.teeOff('daily', day);
    for (const id of r.holes) s.cardGolf(r, parOf(id), false);
    expect(s.golfDaily(day)?.strokes).toBe(parFor(r.holes));
    expect(s.golfDaily('2026-12-25')).toBeNull();
    s.teeOff('daily', day);
    expect(s.golfRound('daily', day)).toBeDefined();
    expect(s.golfRound('daily', '2026-12-25')).toBeUndefined();
  });

  it('offers the round under way, then the next course without a card', () => {
    const s = new GolfStore(new Mem());
    expect(s.golfNext()).toBe('short');
    const b = s.teeOff('boomtown');
    expect(s.golfNext()).toBe('boomtown');
    for (const id of b.holes) s.cardGolf(b, parOf(id), false);
    expect(s.golfNext()).toBe('short');
    const r = s.teeOff('short');
    for (const id of r.holes) s.cardGolf(r, parOf(id), false);
    expect(s.golfNext()).toBe('street');
  });

  it('reads a save it cannot trust field by field', () => {
    const old = normalizeGolfSave({ version: 3 })!;
    expect(old.golf).toEqual({ rounds: {}, best: {}, daily: null, holes: {}, aces: 0, last: 'short' });
    const bad = normalizeGolfSave({ version: 3, golf: { rounds: { street: { id: 'street', card: 'x' }, nine: 4 }, holes: { s1: -3, s2: 2, zz: 1, s3: 'one' }, best: { short: { strokes: 1, card: [] } }, aces: NaN, last: 'moon' } })!;
    expect(bad.golf.rounds).toEqual({});
    expect(bad.golf.holes).toEqual({ s2: 2 });
    expect(bad.golf.best).toEqual({});
    expect([bad.golf.aces, bad.golf.last]).toEqual([0, 'short']);
    // The holes follow from the course; scores and strokes are held to what the hole allows.
    const r = normalizeGolfRound({ id: 'short', holes: ['b9'], card: [{ strokes: 99, up: 1 }], strokes: 50, damage: { gone: [-1], worn: [] } })!;
    expect(r.holes).toEqual(getCourse('short')!.holes.map((h) => h.id));
    expect(r.card).toEqual([{ strokes: parOf('s1') * 2, up: false }]);
    expect(r.strokes).toBe(parOf('s2') * 2 - 1);
    expect(r.damage).toBeNull();
    expect(normalizeDamage({ gone: [1, 2], worn: [[3, 0.4]] })).toEqual({ gone: [1, 2], worn: [[3, 0.4]] });
    expect(normalizeGolfRound({ id: 'daily', card: [] })).toBeNull();
  });
});

describe('the courses', () => {
  it('have their own names, hints a phone can hold and copy in the house style', () => {
    expect(new Set(HOLES.map((h) => h.id)).size).toBe(HOLES.length);
    expect(new Set(HOLES.map((h) => h.name)).size).toBe(HOLES.length);
    for (const h of HOLES) {
      expect(h.name.length, h.name).toBeLessThanOrEqual(18);
      expect(h.hint.length, h.id).toBeLessThanOrEqual(92);
      expect(`${h.name} ${h.hint}`).not.toMatch(/\u2014/);
      expect(h.par).toBeGreaterThanOrEqual(3);
      expect(h.par).toBeLessThanOrEqual(6);
    }
    expect(COURSES.map((c) => c.holes.length)).toEqual([3, 9, 9]);
  });
});
