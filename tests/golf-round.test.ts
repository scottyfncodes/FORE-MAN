import { describe, expect, it } from 'vitest';
import type { StorageLike } from '../src/game/save';
import { neverBot, playStreet, tapBot } from '../src/golf/game/dynamite-bots';
import { dynamiteDef } from '../src/golf/game/dynamite';
import { HOUSES, getHouse } from '../src/golf/game/houses';
import { BAG, DAILY_HOUSES, bagOf, beats, finished, fmtPar, holeOut, houseInPlay, newDailyRound, newStreetRound, normalizeRound, over, roundSetup, scoreWord, spend, toPar } from '../src/golf/game/round';
import { GolfStore, normalizeGolfSave } from '../src/golf/save';

const parOf = (id: string): number => dynamiteDef(getHouse(id)!).par;

class Mem implements StorageLike {
  map = new Map<string, string>();
  getItem = (k: string): string | null => this.map.get(k) ?? null;
  setItem = (k: string, v: string): void => void this.map.set(k, v);
  removeItem = (k: string): void => void this.map.delete(k);
}

describe('a round of the street', () => {
  it('the bag is the score: a house at par pays for itself, one under is a stick up, a perfect crate takes one off', () => {
    const r = newStreetRound(1);
    expect(bagOf(r)).toBe(BAG.street);
    holeOut(r, parOf('h1'), false, 2);
    expect([toPar(r), bagOf(r)]).toEqual([0, BAG.street]);
    holeOut(r, parOf('h2') - 1, false, 3);
    expect([toPar(r), bagOf(r)]).toEqual([-1, BAG.street + 1]);
    holeOut(r, parOf('h3') + 2, true, 0);
    expect([toPar(r), bagOf(r)]).toEqual([0, BAG.street]);
    expect(houseInPlay(r)?.id).toBe('h4');
  });

  it('carries the bag and the combo into the next house, and keeps thrown sticks thrown', () => {
    const r = newStreetRound(9);
    holeOut(r, 1, false, 4);
    const fresh = roundSetup(r);
    expect(fresh.throws).toBe(bagOf(r));
    expect(fresh.combo).toBe(4);
    spend(r, 3);
    expect(roundSetup(r).throws).toBe(bagOf(r) - 3);
    expect(roundSetup(r).seed).toBe(fresh.seed);
    spend(r, 99);
    expect(roundSetup(r).throws).toBe(1);
  });

  it('ends after the last house, or when the bag is empty', () => {
    const r = newStreetRound(2);
    for (const h of HOUSES) holeOut(r, parOf(h.id), false, 0);
    expect(finished(r) && over(r)).toBe(true);
    expect(houseInPlay(r)).toBeUndefined();
    const out = newStreetRound(3);
    expect(playStreet(out, neverBot)).toMatchObject({ houses: 0, toPar: 0 });
    expect(out.bust).toBe(true);
  });

  it('is five houses, the same for everybody that day, and another set another day', () => {
    const a = newDailyRound('2026-12-24');
    expect(newDailyRound('2026-12-24')).toEqual(a);
    expect(a.houses).toHaveLength(DAILY_HOUSES);
    expect(new Set(a.houses).size).toBe(DAILY_HOUSES);
    const days = Array.from({ length: 12 }, (_, i) => newDailyRound(`2027-01-${10 + i}`).houses.join());
    expect(new Set(days).size).toBeGreaterThan(6);
  });

  it('can be played to the end by somebody who only ever taps in time', () => {
    const r = newDailyRound('2026-12-24');
    expect(playStreet(r, tapBot, 3).houses).toBe(DAILY_HOUSES);
  });

  it('is scored in golf', () => {
    expect([-3, -2, -1, 0, 1, 2, 4].map(scoreWord)).toEqual(['ALBATROSS', 'EAGLE', 'BIRDIE', 'PAR', 'BOGEY', 'DOUBLE BOGEY', '4 OVER']);
    expect([-2, 0, 3].map(fmtPar)).toEqual(['−2', 'E', '+3']);
    expect(beats({ houses: 6, toPar: 5 }, { houses: 5, toPar: -9 })).toBe(true);
    expect(beats({ houses: 10, toPar: -3 }, { houses: 10, toPar: -3 })).toBe(false);
    expect(beats({ houses: 10, toPar: -4 }, { houses: 10, toPar: -3 })).toBe(true);
  });
});

describe('a round in the save', () => {
  it('is put down and picked up where it was, stick for stick', () => {
    const mem = new Mem();
    const r = new GolfStore(mem).startRound('street', '2026-12-24', 77);
    const store = new GolfStore(mem);
    const again = store.roundUnderWay('street')!;
    expect(again).toEqual(r);
    holeOut(again, 2, true, 3);
    spend(again, 2);
    store.save();
    expect(new GolfStore(mem).roundUnderWay('street')).toEqual(again);
  });

  it('leaves the save when it ends and keeps the best result; the daily best lasts its day', () => {
    const store = new GolfStore(new Mem());
    const r = store.startRound('street');
    holeOut(r, 2, false, 0);
    r.bust = true;
    expect(store.endRound(r)).toBe(true);
    expect(store.roundUnderWay('street')).toBeUndefined();
    expect(store.endRound({ ...r })).toBe(false);
    const d = store.startRound('daily', '2026-12-24');
    expect(store.roundUnderWay('daily', '2026-12-25')).toBeUndefined();
    holeOut(d, 2, false, 0);
    d.bust = true;
    expect(store.endRound(d)).toBe(true);
    expect(store.dailyBest('2026-12-24')?.houses).toBe(1);
    expect(store.dailyBest('2026-12-25')).toBeNull();
    expect(store.data.dynamite.best?.houses).toBe(1);
  });

  it('a daily visit does not move where the player is on the street', () => {
    const store = new GolfStore(new Mem());
    expect(store.dynStart(HOUSES[8]!, true)).toBe(true);
    expect(store.dynHouse.id).toBe('h1');
  });

  it('a round that does not add up is dropped, and the houses are never read from the save', () => {
    expect(normalizeRound({ kind: 'street', seed: 1, card: [{ used: 99 }] })).toBeNull();
    expect(normalizeRound({ kind: 'daily', seed: 1, card: [] })).toBeNull();
    expect(normalizeRound('x')).toBeNull();
    expect(normalizeRound({ kind: 'street', seed: 1, card: [], houses: ['h10'] })?.houses).toHaveLength(10);
    const old = normalizeGolfSave({ version: 3, dynamite: { current: 'h1', reached: 2, houses: {}, rounds: 4, taught: 2 } })!;
    expect(old.dynamite).toEqual({ current: 'h1', reached: 2, houses: {}, rounds: 4, taught: 2 });
  });
});
