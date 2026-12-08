import { describe, expect, it } from 'vitest';
import type { StorageLike } from '../src/game/save';
import { HOUSES, type HouseDef } from '../src/golf/game/houses';
import { GOLF_SAVE_KEY, GolfStore } from '../src/golf/save';
import { PLAYTEST_HOUSES, playtestFlags } from '../src/golf/ui/playtest';

class Mem implements StorageLike {
  map = new Map<string, string>();
  getItem(k: string): string | null {
    return this.map.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.map.set(k, v);
  }
  removeItem(k: string): void {
    this.map.delete(k);
  }
}

const house = (id: string): HouseDef => HOUSES.find((h) => h.id === id) as HouseDef;
/** The store the app builds for a page address (app.ts). */
const storeFor = (search: string, mem: StorageLike): GolfStore => new GolfStore(mem, playtestFlags(search).houses ? PLAYTEST_HOUSES : []);
const open = (s: GolfStore): string[] => HOUSES.filter((h) => s.houseOpen(h.id)).map((h) => h.id);

describe('playtest house access', () => {
  it('plays the judge houses 6, 8 and 10', () => {
    expect(PLAYTEST_HOUSES).toEqual(['h6', 'h8', 'h10']);
    for (const id of PLAYTEST_HOUSES) expect(house(id).caddie).toBe('judge');
  });

  it('opens 6, 8 and 10 in a fresh tab under ?playtest, and nothing else past house 1', () => {
    expect(open(storeFor('?playtest&pulse=ignore', new Mem()))).toEqual(['h1', 'h6', 'h8', 'h10']);
    expect(open(storeFor('?playtest&judge=plain&pulse=ignore', new Mem()))).toEqual(['h1', 'h6', 'h8', 'h10']);
  });

  it('?playtest=norecord opens the same houses and keeps no record (a participant who declines)', () => {
    expect(playtestFlags('?playtest=norecord&pulse=ignore')).toEqual({ houses: true, log: false, judge: 'lean' });
    expect(playtestFlags('?playtest=norecord&judge=plain')).toEqual({ houses: true, log: false, judge: 'plain' });
    expect(playtestFlags('?playtest&pulse=ignore')).toEqual({ houses: true, log: true, judge: 'lean' });
    expect(playtestFlags('?playtest=1')).toMatchObject({ houses: true, log: true });
    expect(playtestFlags('?judge=plain')).toEqual({ houses: false, log: false, judge: 'plain' });
    expect(open(storeFor('?playtest=norecord&pulse=ignore', new Mem()))).toEqual(['h1', 'h6', 'h8', 'h10']);
  });

  it('leaves normal play on the campaign order', () => {
    for (const q of ['', '?judge=plain', '?pulse=ignore', '?perf']) expect(open(storeFor(q, new Mem()))).toEqual(['h1']);
    const s = storeFor('', new Mem());
    for (const id of ['h1', 'h2', 'h3', 'h4', 'h5']) s.completeHouse(house(id), 3, 1);
    expect(open(s)).toEqual(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
  });

  it('never writes the playtest houses into the save', () => {
    const mem = new Mem();
    const s = storeFor('?playtest', mem);
    s.enterHouse(house('h8'));
    expect(JSON.parse(mem.getItem(GOLF_SAVE_KEY) ?? '{}').campaign.reached).toBe(0);
    // The same storage read without ?playtest: back to the campaign, and the house to go back to is one it reached.
    const normal = storeFor('', mem);
    expect(open(normal)).toEqual(['h1']);
    expect(normal.currentHouse.id).toBe('h1');
  });

  it('keeps access, and the house being played, when the address switches ?judge in the same tab', () => {
    const mem = new Mem();
    const lean = storeFor('?playtest&pulse=ignore', mem);
    lean.enterHouse(house('h6'));
    lean.completeHouse(house('h6'), 4, 2);
    lean.enterHouse(house('h8'));
    // Clearing house 6 moves the campaign on as it always does (to house 7, so 1 to 7 are open).
    const after = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7', 'h8', 'h10'];
    // Editing the address reloads the page: a new store on the same storage.
    const plain = storeFor('?playtest&judge=plain&pulse=ignore', mem);
    expect(open(plain)).toEqual(after);
    expect(plain.currentHouse.id).toBe('h8');
    expect(plain.houseRec('h6').done).toBe(true);
    const back = storeFor('?playtest&pulse=ignore', mem);
    expect(open(back)).toEqual(after);
  });
});
