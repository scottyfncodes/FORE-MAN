import { describe, expect, it } from 'vitest';
import { DEMOLITION, OPENERS, addOpener, demolitionDef, demolitionSetup, demolitionStars, type Opener } from '../src/golf/game/demolition';
import { HOUSES, getHouse, type HouseDef } from '../src/golf/game/houses';
import { COACHED_SHOTS, GolfStore, normalizeGolfSave } from '../src/golf/save';
import { Attempt } from '../src/golf/sim/attempt';
import { cutCost, flightTo, isNew, type Swing } from '../src/golf/sim/shot';
import ones from './demolition-ones.json';

const house = (id: string): HouseDef => getHouse(id) as HouseDef;
const swing = (club: Swing['club'], x: number, y: number, power = 0.9, bend = 0): Swing => ({ club, mark: { x, y, z: 0 }, power, bend });
/** Plays shots one after another, each once the house has gone quiet. */
function play(id: string, ...shots: Swing[]): Attempt {
  const a = new Attempt(demolitionSetup(house(id)));
  for (const s of shots) {
    if (!a.fire(s)) break;
    for (let i = 0; i < 120 * 20 && a.busy && !a.down; i++) a.step();
  }
  return a;
}
const standing = (a: Attempt): number => a.world.parts.filter((p) => p.state === 0).length;

class MemoryStorage {
  private m = new Map<string, string>();
  getItem = (k: string): string | null => this.m.get(k) ?? null;
  setItem = (k: string, v: string): void => void this.m.set(k, v);
  removeItem = (k: string): void => void this.m.delete(k);
}

describe('the placed shot', () => {
  it('flies through its mark at any pull and bend, flatter the harder it is hit', () => {
    const tee = { x: 0, z: 22 };
    const pitch = (power: number): number => {
      const f = flightTo(tee, swing('blast', 2, 1.8, power));
      return f.vy / Math.hypot(f.vx, f.vz);
    };
    for (const power of [0, 0.5, 1])
      for (const bend of [-1, -0.3, 0, 1]) {
        const s = swing('blast', 2.4, 2.1, power, bend);
        const f = flightTo(tee, s);
        const t = f.time;
        expect(f.x0 + f.vx * t + 0.5 * f.ax * t * t).toBeCloseTo(s.mark.x, 6);
        expect(f.y0 + f.vy * t - 0.5 * 9.81 * t * t).toBeCloseTo(s.mark.y, 6);
        expect(f.z0 + f.vz * t + 0.5 * f.az * t * t).toBeCloseTo(s.mark.z, 6);
      }
    expect(pitch(1)).toBeLessThan(pitch(0.5));
    expect(pitch(0.5)).toBeLessThan(pitch(0));
  });

  it('goes in where the guide says it will', () => {
    for (const s of [swing('blast', 1.2, 1.7, 0.8, 0.4), swing('drill', -3.4, 1.4, 0.7, -0.5), swing('sweep', 2.6, 1.6, 0.6)]) {
      const a = new Attempt(demolitionSetup(house('h1')));
      const at = a.world.predictSlug(s).at;
      a.fire(s);
      let hit: { x: number; y: number; z: number } | undefined;
      for (let i = 0; i < 600 && !hit; i++) {
        a.step();
        const e = a.sim.find((v) => v.t === 'struck');
        if (e && e.t === 'struck') hit = e;
      }
      expect(at && hit).toBeTruthy();
      if (at && hit) expect(Math.hypot(at.x - hit.x, at.y - hit.y, at.z - hit.z)).toBeLessThan(0.6);
    }
  });

  it('does the same thing every time', () => {
    const s = [swing('blast', 1.1, 1.6, 0.7, 0.3), swing('sweep', -2, 1.4, 0.9)];
    const [a, b] = [play('h2', ...s), play('h2', ...s)];
    expect(a.strain).toBe(b.strain);
    expect(a.world.parts.map((p) => p.state)).toEqual(b.world.parts.map((p) => p.state));
  });

  it('makes a hole of a different shape with each club', () => {
    const span = (club: Swing['club']): { x: number; z: number } => {
      const a = play('h5', swing(club, 3.6, 1.6, 0.8));
      const at = a.sim.filter((e) => e.t === 'bored' || e.t === 'cut') as Array<{ x: number; z: number }>;
      const w = (k: 'x' | 'z'): number => Math.max(...at.map((e) => e[k])) - Math.min(...at.map((e) => e[k]));
      return { x: w('x'), z: w('z') };
    };
    const [drill, sweep] = [span('drill'), span('sweep')];
    expect(drill.z).toBeGreaterThan(4);
    expect(drill.x).toBeLessThan(2);
    expect(sweep.x).toBeGreaterThan(3);
    expect(sweep.z).toBeLessThan(1);
  });

  it('is stopped by new brick when it is a chain', () => {
    const a = play('h5', swing('sweep', 3, 1.6, 1));
    const fresh = a.world.parts.filter(isNew);
    expect(fresh.length).toBeGreaterThan(10);
    expect(fresh.every((p) => cutCost(p) === Infinity)).toBe(true);
    // The chain runs from the right toward the new middle (x -1.8 to 1.8) and stops at its edge.
    const cut = a.sim.flatMap((e) => (e.t === 'cut' ? [e.x] : []));
    expect(cut.length).toBeGreaterThan(0);
    expect(Math.min(...cut)).toBeGreaterThan(1.4);
    expect(fresh.every((p) => p.state === 0)).toBe(true);
  });
});

describe('an attempt', () => {
  it('leaves every house standing and unstrained until somebody hits it', () => {
    for (const h of HOUSES) {
      const a = new Attempt(demolitionSetup(h));
      const all = standing(a);
      for (let i = 0; i < 240; i++) a.step();
      expect([h.id, a.strain, a.down]).toEqual([h.id, 0, false]);
      // The last house sheds one loose brick as it settles, in every mode.
      expect(all - standing(a)).toBeLessThanOrEqual(h.id === 'h10' ? 1 : 0);
    }
  });

  it('never lets the strain go back down, and takes one shot at a time', () => {
    const a = new Attempt(demolitionSetup(house('h4')));
    let worst = 0;
    for (const s of [swing('drill', 2, 1.4), swing('blast', -1, 1.6, 0.4), swing('sweep', 0.5, 1.2)]) {
      if (!a.fire(s)) break;
      expect(a.fire(s)).toBe(false);
      for (let i = 0; i < 2400 && a.busy && !a.down; i++) {
        a.step();
        expect(a.strain).toBeGreaterThanOrEqual(worst);
        worst = a.strain;
      }
    }
    expect(a.shots).toBeGreaterThan(1);
  });

  it('reads the wall the house would miss, not the furniture', () => {
    const a = new Attempt(demolitionSetup(house('h4')));
    const worth = a.legs.worth();
    const P = a.world.parts;
    expect(P.every((p) => p.kind === 'brick' || p.kind === 'lintel' || p.kind === 'partition' || worth[p.id] === 0)).toBe(true);
    const ground = P.filter((p) => p.kind === 'brick' && p.y > 0.7 && p.y < 2.5).map((p) => worth[p.id] as number);
    expect(Math.max(...ground)).toBeCloseTo(1, 5);
    // It tells legs apart on a house nobody has touched.
    expect(ground.filter((v) => v < 0.4).length).toBeGreaterThan(20);
  });

  // The game says "it goes in one" and names the clubs: every one of those is played here.
  for (const h of HOUSES)
    it(`${h.name} comes down in one with ${demolitionDef(h).ones.join(', ')}`, () => {
      const shots = (ones as Record<string, Swing[]>)[h.id] as Swing[];
      expect(shots.map((s) => s.club)).toEqual(demolitionDef(h).ones);
      for (const s of shots) {
        const a = play(h.id, s);
        expect([s.club, a.down, a.shots]).toEqual([s.club, true, 1]);
      }
    });

  it('pays stars against par', () => {
    const { par } = DEMOLITION.h4 as { par: number };
    expect([1, par - 1, par, par + 1].map((n) => demolitionStars(house('h4'), n))).toEqual([3, 3, 2, 1]);
  });
});

describe('the book of first shots', () => {
  const o = (x: number, strain: number, club: Swing['club'] = 'blast'): Opener => ({ ...swing(club, x, 1.5), strain });
  it('keeps the best, best first, one to a spot', () => {
    let book: Opener[] = [];
    for (const v of [o(0, 0.3), o(0.2, 0.5), o(0.1, 0.4), o(2, 0.9), o(0, 0.2, 'drill')]) book = addOpener(book, v);
    expect(book.map((b) => [b.club, b.strain])).toEqual([['blast', 0.9], ['blast', 0.5], ['drill', 0.2]]);
    for (let i = 0; i < 9; i++) book = addOpener(book, o(-i, 0.6 + i / 100));
    expect(book).toHaveLength(OPENERS);
    expect(book[0]?.strain).toBe(0.9);
  });
});

describe('the save', () => {
  it('starts fresh beside an old save and touches nothing in it', () => {
    const old = new GolfStore(new MemoryStorage()).data as unknown as Record<string, unknown>;
    const { demolition: _none, ...before } = JSON.parse(JSON.stringify(old)) as Record<string, unknown>;
    (before.dynamite as { taught: number }).taught = 1;
    const { demolition, ...after } = normalizeGolfSave(before) as unknown as Record<string, unknown>;
    expect(after).toEqual(before);
    expect(demolition).toEqual({ current: 'h1', reached: 0, houses: {}, coached: 0 });
  });

  it('records a house, opens the next and comes back the same', () => {
    const disk = new MemoryStorage();
    const s = new GolfStore(disk);
    expect(s.demOpen('h2')).toBe(false);
    s.demOpened(house('h1'), { ...swing('blast', 1, 1.5), strain: 0.4 });
    expect(s.demDown(house('h1'), 3, 'drill')).toMatchObject({ best: true, ace: false });
    expect(s.demDown(house('h1'), 1, 'drill')).toMatchObject({ best: true, ace: true });
    expect(s.demDown(house('h1'), 1, 'drill')).toMatchObject({ best: false, ace: false });
    expect(s.demOpen('h2')).toBe(true);
    expect(s.aces).toBe(1);
    expect(new GolfStore(disk).data.demolition).toEqual(s.data.demolition);
  });

  it('throws out what is not a shot', () => {
    const raw = JSON.parse(JSON.stringify(new GolfStore(new MemoryStorage()).data));
    raw.demolition = { current: 'h9', reached: 2.7, coached: 99, houses: { h1: { best: -4, aces: ['drill', 'cannon'], tries: 'x', openers: [null, { club: 'blast' }, { club: 'blast', mark: { x: 999, y: 1, z: 0 }, power: 7, bend: 0, strain: 0.5 }] }, nope: {} } };
    const d = (normalizeGolfSave(raw) as NonNullable<ReturnType<typeof normalizeGolfSave>>).demolition;
    expect([d.current, d.reached, d.coached, Object.keys(d.houses)]).toEqual(['h3', 2, COACHED_SHOTS, ['h1']]);
    expect(d.houses.h1).toEqual({ best: 0, aces: ['drill'], tries: 0, openers: [{ club: 'blast', mark: { x: 20, y: 1, z: 0 }, power: 1, bend: 0, strain: 0.5 }] });
  });
});
