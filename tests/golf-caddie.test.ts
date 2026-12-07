import { describe, expect, it } from 'vitest';
import PAR from './golf-par.json';
import { JUDGE_NOTHING, areaWords, caddieArea, explainLine, judgeLine, pointLine, pointLit } from '../src/golf/game/caddie';
import { HOUSES, houseLevel } from '../src/golf/game/houses';
import { inspectNote, inspectShot, reachableWeakPoints, shotAt } from '../src/golf/game/solve';
import { predict } from '../src/golf/sim/aim';
import { BALLS } from '../src/golf/sim/balls';
import { Session } from '../src/golf/sim/session';

// The caddie gives away less as the street goes on: the shot on the first two houses, where to
// look and what to watch for on the next three, and from the sixth only a judgement of the shot
// the player lines up. It never changes what the forecast says, only how much of it it hands over.
describe('caddie progression', () => {
  it('points on houses 1 and 2, explains on 3 to 5, judges from 6 on', () => {
    expect(HOUSES.map((h) => h.caddie)).toEqual(['point', 'point', 'explain', 'explain', 'explain', 'judge', 'judge', 'judge', 'judge', 'judge']);
  });

  for (const h of HOUSES) {
    it(`${h.id}: says what its mode allows and no more`, () => {
      const s = new Session(houseLevel(h), 7);
      const w = s.world;
      const spot = reachableWeakPoints(w, 1, s.mods())[0]!;
      expect(spot).toBeDefined();
      if (h.caddie === 'point') {
        const lit = pointLit(w, spot);
        expect(lit.length).toBeGreaterThan(0);
        // The part the ball really meets is lit too, when it is a piece of wall.
        if (w.parts[spot.struck]!.house && !w.parts[spot.struck]!.model) expect(lit).toContain(spot.struck);
        expect(pointLine(spot)).toMatch(/^Hit the yellow\./);
        return;
      }
      if (h.caddie === 'explain') {
        const line = explainLine(w, spot);
        expect(line.startsWith(`Look ${areaWords(caddieArea(w, spot))}.`)).toBe(true);
        expect(line).not.toMatch(/yellow/i);
        if (spot.roofChained) expect(line).toMatch(/gas/);
        // A third of a wall is an area, not a shot point.
        const a = caddieArea(w, spot);
        expect(Math.max(a.x1 - a.x0, a.z1 - a.z0)).toBeGreaterThan(2.5);
        return;
      }
      // Judge: it has nothing to say until a shot is lined up, then judges that shot.
      expect(judgeLine(null, spot)).toBe(JUDGE_NOTHING);
      expect(JUDGE_NOTHING).toMatch(/^Tap the spot you would hit, then ask me\./);
      const m = s.mods();
      const atBest = inspectShot(w, predict(w, shotAt(w, 'standard', w.parts[spot.part]!, 1, m).shot, m), BALLS.standard, m.damage);
      expect(judgeLine(atBest, spot)).toMatch(/I would not change it\.$/);
      const low = inspectShot(w, predict(w, shotAt(w, 'standard', { x: 0, y: 0.2, z: 1.5 }, 0.3, m).shot, m), BALLS.standard, m.damage);
      expect(judgeLine(low, spot)).not.toMatch(/I would not change it/);
    });
  }

  it('a judgement keeps the gas apart from the structure', () => {
    const h = HOUSES[6]!;
    const s = new Session(houseLevel(h), 7);
    const w = s.world;
    const spot = reachableWeakPoints(w, 1, s.mods())[0]!;
    const m = s.mods();
    const v = inspectShot(w, predict(w, shotAt(w, 'standard', w.parts[spot.part]!, 1, m).shot, m), BALLS.standard, m.damage);
    expect(v.roofChained).toBeGreaterThan(0);
    expect(judgeLine(v, spot)).toMatch(/gas/);
  });

  it('between spots rated the same, picks the one that needs no bottle set off by falling masonry', () => {
    for (const h of HOUSES) {
      const s = new Session(houseLevel(h), 7);
      const spots = reachableWeakPoints(s.world, 12, s.mods());
      for (const sp of spots) {
        expect(sp.roofSure).toBeLessThanOrEqual(sp.roof);
        if (!sp.gas) expect(sp.roofSure).toBe(sp.roof);
      }
      for (let i = 1; i < spots.length; i++) {
        const a = spots[i - 1]!;
        const b = spots[i]!;
        expect(a.roof > b.roof || (a.roof === b.roof && a.roofSure >= b.roofSure)).toBe(true);
      }
    }
  });

  // Measured before the tie-break: on H9 the caddie's pick claimed 4 and brought down 2 (its chain
  // leaned on bottles set off by falling masonry), and on H3 after the first par shot it claimed 4
  // and brought down none. Both now pick a spot that does what it says.
  const fire = (s: Session, t: { x: number; y: number; z: number }): void => {
    s.fire(shotAt(s.world, 'standard', t, 1, s.mods()).shot);
    for (let i = 0; i < 8000 && s.phase !== 'aim'; i++) s.step();
    for (let i = 0; i < 600; i++) s.step();
  };
  for (const [id, shots] of [['h9', 0], ['h3', 1]] as const) {
    it(`${id}${shots ? ' after the first par shot' : ''}: the caddie's pick brings down what it claims`, () => {
      const h = HOUSES.find((q) => q.id === id)!;
      const mk = (): Session => {
        const s = new Session(houseLevel(h), 7, { fastResolve: true });
        for (const [x, y, z] of (PAR as Record<string, number[][]>)[id]!.slice(0, shots)) fire(s, { x: x!, y: y!, z: z! });
        return s;
      };
      const s0 = mk();
      const spot = reachableWeakPoints(s0.world, 1, s0.mods())[0]!;
      const before = s0.world.roofSections().down;
      const s = mk();
      fire(s, s.world.parts[spot.part]!);
      expect(s.world.roofSections().down - before).toBeGreaterThanOrEqual(spot.roof);
    });
  }

  it('judging a tapped spot at a soft pull says what a full pull there does', () => {
    // A tap keeps whatever pull was last set. At 30% the caddie's best spot on H9 only glances off;
    // judged at that alone, the player would be told nothing comes down. A full pull there is the shot.
    const h = HOUSES.find((q) => q.id === 'h9')!;
    const s = new Session(houseLevel(h), 7);
    const w = s.world;
    const m = s.mods();
    const spot = reachableWeakPoints(w, 1, m)[0]!;
    const t = w.parts[spot.part]!;
    const at = (pull: number) => {
      const a = shotAt(w, 'standard', t, pull, m);
      return { view: inspectShot(w, predict(w, a.shot, m, 4), BALLS.standard, m.damage), reach: a.reach };
    };
    const soft = at(0.3);
    const full = at(1).view;
    expect(full.roof).toBeGreaterThan(soft.view.roof);
    expect(soft.view.patch).toEqual([]);
    const line = judgeLine({ at: soft.view, reach: soft.reach, pull: 0.3, full }, spot);
    expect(line).toMatch(/^At this pull it glances off\. Pulled all the way, /);
    expect(line).toMatch(/I would not change it\.$/);
    // At full pull there is no aside.
    expect(judgeLine({ at: full, reach: true, pull: 1, full: null }, spot)).not.toMatch(/Pulled all the way/);
  });

  it('a roof claim that hinges on bricks setting off the gas says so', () => {
    // H4, the way a player who heeds the caddie plays it: the area it names, swept with Inspect,
    // the best reading taken. After the first shot the best reading is 4 roof sections, all of it
    // through a bottle that only goes if masonry falls on it; fired, it brings down none.
    const h = HOUSES.find((q) => q.id === 'h4')!;
    const s = new Session(houseLevel(h), 7, { fastResolve: true });
    const best = (): { t: { x: number; y: number; z: number }; v: ReturnType<typeof inspectShot> } => {
      const w = s.world;
      const m = s.mods();
      const a = caddieArea(w, reachableWeakPoints(w, 1, m)[0]!);
      let out = null as null | { t: { x: number; y: number; z: number }; v: ReturnType<typeof inspectShot> };
      let score = -1;
      for (const fy of [0.2, 0.5, 0.8]) for (const fa of [0.2, 0.5, 0.8]) {
        const y = a.y0 + fy * (a.y1 - a.y0);
        const t = a.wall === 'left' || a.wall === 'right' ? { x: a.x0, y, z: a.z0 + fa * (a.z1 - a.z0) } : { x: a.x0 + fa * (a.x1 - a.x0), y, z: a.z0 };
        const v = inspectShot(w, predict(w, shotAt(w, 'standard', t, 1, m).shot, m, 4), BALLS.standard, m.damage);
        const sc = v.roof * 1000 + v.threatened.length;
        if (sc > score) { score = sc; out = { t, v }; }
      }
      return out!;
    };
    fire(s, best().t);
    const { t, v } = best();
    expect(v.roof).toBe(4);
    expect(v.roofMasonry).toBe(v.roofChained);
    expect(inspectNote(s.world, v)).toMatch(/If falling bricks set off the gas, 4 roof sections could follow\./);
    const before = s.world.roofSections().down;
    fire(s, t);
    expect(s.world.roofSections().down - before).toBe(0);
  });

  it('judging a shot that rests on bricks setting off the gas points out the surer one', () => {
    // The same roof as the best spot, but all of it only if falling masonry sets a bottle off.
    const h = HOUSES.find((q) => q.id === 'h9')!;
    const s = new Session(houseLevel(h), 7);
    const w = s.world;
    const m = s.mods();
    const spot = reachableWeakPoints(w, 1, m)[0]!;
    const t = w.parts[spot.part]!;
    const v = inspectShot(w, predict(w, shotAt(w, 'standard', t, 1, m).shot, m, 4), BALLS.standard, m.damage);
    expect(spot.roofSure).toBeGreaterThan(0);
    expect(judgeLine(v, spot)).toMatch(/I would not change it\.$/);
    const shaky = { ...v, roofChained: v.roof, roofMasonry: v.roof };
    const line = judgeLine(shaky, spot);
    expect(line).toMatch(/If falling bricks set it off, /);
    expect(line).toMatch(/There is a surer shot on this house\.$/);
  });
});
