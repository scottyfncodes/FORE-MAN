import { describe, expect, it } from 'vitest';
import PAR from './golf-par.json';
import { CORNER_IN, JUDGE_NOTHING, LEAN_NEAR, areaWords, caddieArea, explainLine, judgeLine, lean, leanWords, pointLine, pointLit, surest } from '../src/golf/game/caddie';
import type { CaddieSpot } from '../src/golf/game/solve';
import { HOUSES, houseLevel, teaches } from '../src/golf/game/houses';
import { inspectNote, inspectShot, pureShotAt, reachableWeakPoints, shotAt } from '../src/golf/game/solve';
import { STRIKE } from '../src/golf/sim/strike';
import { predict } from '../src/golf/sim/aim';
import { BALLS } from '../src/golf/sim/balls';
import { Session } from '../src/golf/sim/session';

/** A full standard shot at t, aimed off for the wind and struck pure, played out until the house is still. */
const fire = (s: Session, t: { x: number; y: number; z: number }): void => {
  s.fire(pureShotAt(s.world, 'standard', t, 1, s.mods()).shot);
  for (let i = 0; i < 8000 && s.phase !== 'aim'; i++) s.step();
  for (let i = 0; i < 600; i++) s.step();
};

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
        // Past the teaching houses it says where the load runs, never how much will fall.
        const line = explainLine(w, spot, teaches(h));
        if (!teaches(h)) expect(line).not.toMatch(/\d|roof sections?\b|\b(one|two|three|four|five|six|eight)\b/i);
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
      const atBest = inspectShot(w, predict(w, pureShotAt(w, 'standard', w.parts[spot.part]!, 1, m).shot, m), BALLS.standard, m.damage * STRIKE.punch);
      expect(judgeLine(atBest, spot)).toMatch(/I would not change it\.$/);
      expect(judgeLine(atBest, spot)).not.toMatch(/\d/);
      const low = inspectShot(w, predict(w, pureShotAt(w, 'standard', { x: 0, y: 0.2, z: 1.5 }, 0.3, m).shot, m), BALLS.standard, m.damage * STRIKE.punch);
      expect(judgeLine(low, spot)).not.toMatch(/I would not change it/);
    });
  }

  it('a judgement keeps the gas apart from the structure', () => {
    const h = HOUSES[6]!;
    const s = new Session(houseLevel(h), 7);
    const w = s.world;
    const spot = reachableWeakPoints(w, 1, s.mods())[0]!;
    const m = s.mods();
    const v = inspectShot(w, predict(w, pureShotAt(w, 'standard', w.parts[spot.part]!, 1, m).shot, m), BALLS.standard, m.damage * STRIKE.punch);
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
    // The caddie's full search on all ten houses: about 5 s on a CI runner, past the 5 s default.
  }, 60_000);

  // Measured before the tie-break: on H9 the caddie's pick claimed 4 and brought down 2 (its chain
  // leaned on bottles set off by falling masonry), and on H3 after the first par shot it claimed 4
  // and brought down none. Both now pick a spot that does what it says.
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
    // A tap keeps whatever pull was last set. At 30% the caddie's best spot on H9 only chips a brick;
    // judged at that alone, the player would be told the roof will not notice. A full pull there is the shot.
    const h = HOUSES.find((q) => q.id === 'h9')!;
    const s = new Session(houseLevel(h), 7);
    const w = s.world;
    const m = s.mods();
    const spot = reachableWeakPoints(w, 1, m)[0]!;
    const t = w.parts[spot.part]!;
    const at = (pull: number) => {
      const a = pureShotAt(w, 'standard', t, pull, m);
      return { view: inspectShot(w, predict(w, a.shot, m, 4), BALLS.standard, m.damage * STRIKE.punch), reach: a.reach };
    };
    const soft = at(0.3);
    const full = at(1).view;
    expect(full.roof).toBeGreaterThan(soft.view.roof);
    expect(soft.view.roof).toBe(0);
    const line = judgeLine({ at: soft.view, reach: soft.reach, pull: 0.3, full }, spot);
    expect(line).toMatch(/The roof will not notice\. Pulled all the way, (it takes roof with it|the gas could take some roof)\. I would not change it\.$/);
    // Glancing off at this pull: said as this pull, then the full pull.
    const glance = judgeLine({ at: { ...soft.view, patch: [], sure: [], threatened: [] }, reach: true, pull: 0.3, full }, spot);
    expect(glance).toMatch(/^At this pull it glances off\. Pulled all the way, /);
    // At full pull there is no aside.
    expect(judgeLine({ at: full, reach: true, pull: 1, full: null }, spot)).not.toMatch(/Pulled all the way/);
  });

  it('a roof claim that hinges on bricks setting off the gas says so', () => {
    // H3 after its first par shot: a shot low on the left reads 4 roof sections, all of it through
    // a bottle that only goes if masonry falls on it. Fired, it brings down none.
    const h = HOUSES.find((q) => q.id === 'h3')!;
    const s = new Session(houseLevel(h), 7, { fastResolve: true });
    const [x, y, z] = (PAR as Record<string, number[][]>).h3![0]!;
    fire(s, { x: x!, y: y!, z: z! });
    const w = s.world;
    const m = s.mods();
    const t = { x: -4.1, y: 2.2666666666666666, z: 0 };
    const v = inspectShot(w, predict(w, pureShotAt(w, 'standard', t, 1, m).shot, m, 4), BALLS.standard, m.damage * STRIKE.punch);
    expect(v.roof).toBe(4);
    expect(v.roofMasonry).toBe(v.roofChained);
    expect(v.roofChained).toBe(v.roof);
    expect(inspectNote(w, v)).toMatch(/If falling bricks set off the gas, 4 roof sections could follow\./);
    const before = w.roofSections().down;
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
    const v = inspectShot(w, predict(w, pureShotAt(w, 'standard', t, 1, m).shot, m, 4), BALLS.standard, m.damage * STRIKE.punch);
    expect(spot.roofSure).toBeGreaterThan(0);
    expect(judgeLine(v, spot)).toMatch(/I would not change it\.$/);
    const shaky = { ...v, roofChained: v.roof, roofMasonry: v.roof };
    const line = judgeLine(shaky, spot);
    expect(line).toMatch(/If falling bricks set it off, /);
    expect(line).toMatch(/There is a surer shot on this house\.$/);
  });

});

// Once a player has gone ESCALATE_AFTER shots without roof coming down, the caddie that explains
// sends them to the surest spot its search found.
describe('caddie escalation', () => {
  const spot = (o: Partial<CaddieSpot>): CaddieSpot => ({ part: 0, count: 0, roof: 0, patch: [], struck: 0, roofChained: 0, gas: 0, roofSupport: 0, roofSure: 0, ...o });

  it('the surest spot: the most roof without bricks setting off the gas, ties to the caddie order', () => {
    expect(surest([])).toBeUndefined();
    const gamble = spot({ part: 1, roof: 4, roofChained: 4, roofSure: 0 });
    const sure = spot({ part: 2, roof: 2, roofSure: 2 });
    const sureToo = spot({ part: 3, roof: 2, roofSure: 2 });
    expect(surest([gamble, sure, sureToo])).toBe(sure);
    expect(surest([gamble])).toBe(gamble);
  });

  it('where it explains, the spot it sends a stuck player to brings down what the structure says', () => {
    // The surest spot's claim leans on no guess about falling bricks: fired, at least that much
    // comes down, on every explaining house, fresh and after its first par shot.
    for (const h of HOUSES.filter((q) => q.caddie === 'explain')) {
      for (const shots of [0, 1]) {
        const mk = (): Session => {
          const s = new Session(houseLevel(h), 7, { fastResolve: true });
          for (const [x, y, z] of (PAR as Record<string, number[][]>)[h.id]!.slice(0, shots)) fire(s, { x: x!, y: y!, z: z! });
          return s;
        };
        const s0 = mk();
        if (s0.completed) continue;
        const sure = surest(reachableWeakPoints(s0.world, 12, s0.mods()))!;
        expect(sure, `${h.id}/${shots}`).toBeDefined();
        if (!sure.gas) expect(explainLine(s0.world, sure)).not.toMatch(/falling bricks/);
        const s = mk();
        const before = s.world.roofSections().down;
        fire(s, s.world.parts[sure.part]!);
        expect(s.world.roofSections().down - before, `${h.id}/${shots}`).toBeGreaterThanOrEqual(sure.roofSure);
      }
    }
  }, 60_000);
});

// A judging caddie that is not keeping the shot lined up says which way its best spot lies from it:
// a direction, never a place, never lit. The player still has to line up the shot and ask again.
describe('judge leans', () => {
  it('says the way across and up to the best spot, and nothing for a shot it would keep', () => {
    for (const id of ['h6', 'h7', 'h8', 'h9', 'h10']) {
      const h = HOUSES.find((q) => q.id === id)!;
      const s = new Session(houseLevel(h), 7);
      const w = s.world;
      const m = s.mods();
      const best = reachableWeakPoints(w, 1, m)[0]!;
      const p = w.parts[best.part]!;
      const read = (t: { x: number; y: number; z: number }) => inspectShot(w, predict(w, pureShotAt(w, 'standard', t, 1, m).shot, m, 4), BALLS.standard, m.damage * STRIKE.punch);
      // At the spot itself: kept, no lean.
      const atBest = read(p);
      expect(judgeLine(atBest, best, lean(w, p, best))).toBe(judgeLine(atBest, best));
      // Off to one side and below on the same wall: the lean points back at it.
      expect(caddieArea(w, best).wall).toBe('front');
      const d = p.x > 0 ? -2.5 : 2.5; // towards the middle, so the aim stays on the front wall
      const dy = p.y > 2 ? -1.5 : 1.5;
      for (const t of [{ x: p.x + d, y: p.y + dy, z: p.z }, { x: p.x + d / 2, y: p.y, z: p.z }]) {
        const l = lean(w, t, best);
        expect(l.wall).toBeNull();
        expect(l.across).toBe(Math.sign(p.x - t.x));
        expect(l.up).toBe(Math.sign(p.y - t.y));
        // A front-wall spot never sends anyone to a corner.
        expect(l.corner).toBeUndefined();
        expect(leanWords(l)).not.toMatch(/corner/);
      }
      expect(lean(w, { x: p.x + LEAN_NEAR / 2, y: p.y - LEAN_NEAR / 2, z: p.z }, best)).toMatchObject({ across: 0, up: 0 });
      // On another wall: it says which.
      const box = w.info.interior;
      const side = w.parts.find((q) => q.house && q.wall === 'right' && q.y < w.info.wallTop && q.z < box.maxZ - 1 && q.z > box.minZ + 1)!;
      expect(lean(w, side, best)).toMatchObject({ wall: 'front', on: 'right' });
    }
  });

  it('a lean in words, after the verdict, only where there is roof to be had', () => {
    expect(leanWords({ wall: null, on: 'front', across: -1, up: 1 })).toBe('Try higher, and further left.');
    expect(leanWords({ wall: null, on: 'front', across: 1, up: 0 })).toBe('Try further right.');
    expect(leanWords({ wall: null, on: 'left', across: 1, up: -1 })).toBe('Try lower, and further back.');
    expect(leanWords({ wall: null, on: 'right', across: -1, up: 0 })).toBe('Try nearer the front.');
    expect(leanWords({ wall: null, on: 'front', across: 0, up: 0 })).toBe('You are close.');
    expect(leanWords({ wall: 'left', on: 'front', across: 0, up: 0 })).toBe('Wrong wall. Try the left one.');
    expect(leanWords({ wall: 'front', on: 'right', across: 0, up: 0 })).toBe('Wrong wall. Try the front one.');
    // A side-wall spot, the shot on the front: the corner while away from it, then the height alone.
    expect(leanWords({ wall: null, on: 'front', corner: 'right', across: 1, up: 0 })).toBe('Try the right corner.');
    expect(leanWords({ wall: null, on: 'front', corner: 'left', across: -1, up: -1 })).toBe('Try the left corner, and lower.');
    expect(leanWords({ wall: null, on: 'front', corner: 'right', across: 1, up: 1 })).toBe('Try the right corner, and higher.');
    expect(leanWords({ wall: null, on: 'front', corner: 'right', across: 0, up: -1 })).toBe('Try lower.');
    expect(leanWords({ wall: null, on: 'front', corner: 'right', across: 0, up: 0 })).toBe('You are close.');
    const h = HOUSES.find((q) => q.id === 'h9')!;
    const s = new Session(houseLevel(h), 7);
    const w = s.world;
    const m = s.mods();
    const best = reachableWeakPoints(w, 1, m)[0]!;
    const low = inspectShot(w, predict(w, pureShotAt(w, 'standard', { x: 0, y: 0.2, z: 1.5 }, 0.3, m).shot, m), BALLS.standard, m.damage * STRIKE.punch);
    const l = lean(w, { x: -3, y: 0.4, z: 0 }, best);
    expect(judgeLine(low, best, l)).toBe(`${judgeLine(low, best)} ${leanWords(l)}`);
    // Nothing lined up: how to line one up, no lean.
    expect(judgeLine(null, best, l)).toBe(JUDGE_NOTHING);
    // No roof to be had: no lean.
    expect(judgeLine(low, { ...best, roof: 0 }, l)).toBe(judgeLine(low, { ...best, roof: 0 }));
  });

  it('the wall is the face the player aimed at, not the part the ball meets through a hole', () => {
    // Measured on a phone: on H8 after its first shot, an aim on the right of the front wall went
    // in through the hole and met a side-wall part first. Judged by that part, the caddie told a
    // player aiming at the front wall "Wrong wall. Try the front one." (Re-measured on the
    // current par line, where the hole is high on the right.)
    const h = HOUSES.find((q) => q.id === 'h8')!;
    const s = new Session(houseLevel(h), 7, { fastResolve: true });
    const [x, y, z] = (PAR as Record<string, number[][]>).h8![0]!;
    fire(s, { x: x!, y: y!, z: z! });
    const w = s.world;
    const m = s.mods();
    const best = reachableWeakPoints(w, 1, m)[0]!;
    expect(caddieArea(w, best).wall).toBe('front');
    const aim = { x: 4, y: 2.9, z: -0.35 };
    // Read as the judge reads a lined-up shot: from the tap itself, wind and all.
    const v = inspectShot(w, predict(w, shotAt(w, 'standard', aim, 1, m).shot, m, 4), BALLS.standard, m.damage * STRIKE.punch);
    expect(['left', 'right', 'back']).toContain(w.parts[v.struck]!.wall);
    const l = lean(w, aim, best);
    expect(l).toMatchObject({ wall: null, on: 'front' });
    expect(judgeLine(v, best, l)).not.toMatch(/Wrong wall/);
  });

  it('a shot that falls short at this pull: pull first, never higher or lower', () => {
    const h = HOUSES.find((q) => q.id === 'h9')!;
    const s = new Session(houseLevel(h), 7);
    const w = s.world;
    const m = s.mods();
    const best = reachableWeakPoints(w, 1, m)[0]!;
    const p = w.parts[best.part]!;
    const aim = { x: p.x + (p.x > 0 ? -3 : 3), y: p.y + 3, z: p.z };
    const short = pureShotAt(w, 'standard', aim, 0.05, m);
    expect(short.reach).toBe(false);
    const at = inspectShot(w, predict(w, short.shot, m, 4), BALLS.standard, m.damage * STRIKE.punch);
    const full = inspectShot(w, predict(w, pureShotAt(w, 'standard', aim, 1, m).shot, m, 4), BALLS.standard, m.damage * STRIKE.punch);
    const l = lean(w, aim, best);
    expect(l.up).toBe(-1);
    expect(l.across).not.toBe(0);
    const line = judgeLine({ at, reach: false, pull: 0.05, full }, best, l);
    expect(line).toMatch(/^At this pull it drops short\./);
    expect(line).not.toMatch(/higher|lower/);
    expect(line).toMatch(/Try further (left|right)\.$/);
    // Only up or down to say: nothing after the verdict.
    const upOnly = { ...l, across: 0 as const };
    expect(judgeLine({ at, reach: false, pull: 0.05, full }, best, upOnly)).toBe(judgeLine({ at, reach: false, pull: 0.05, full }, best));
    // Reaching, the same lean keeps its higher or lower.
    expect(judgeLine({ at: full, reach: true, pull: 1, full: null }, best, l)).toMatch(/Try lower/);
  });

  it('a spot at the front end of a side wall: the lean names the front corner on that side, where a tap reaches it', () => {
    // H8 after one shot low on the left: the best spot is on the right wall, just back from the corner.
    // From the tee that wall barely shows; "Wrong wall. Try the right one." did not say where to tap.
    const h = HOUSES.find((q) => q.id === 'h8')!;
    const s = new Session(houseLevel(h), 7, { fastResolve: true });
    s.fire(pureShotAt(s.world, 'standard', { x: -5.2, y: 0.75, z: -0.02 }, 0.9, s.mods()).shot);
    for (let i = 0; i < 8000 && s.phase !== 'aim'; i++) s.step();
    const w = s.world;
    const m = s.mods();
    const best = reachableWeakPoints(w, 12, m)[0]!;
    const p = w.parts[best.part]!;
    expect(caddieArea(w, best).wall).toBe('right');
    const read = (t: { x: number; y: number; z: number }, pull = 1) => inspectShot(w, predict(w, pureShotAt(w, 'standard', t, pull, m).shot, m, 4), BALLS.standard, m.damage * STRIKE.punch);
    const corner = { x: w.info.W / 2 - CORNER_IN, y: p.y, z: 0 };
    // Away to the left: the right corner, and the height when it is off.
    expect(lean(w, { x: -2, y: p.y, z: 0 }, best)).toEqual({ wall: null, on: 'front', corner: 'right', across: 1, up: 0 });
    expect(lean(w, { x: -2, y: p.y + 2, z: 0 }, best)).toMatchObject({ corner: 'right', across: 1, up: -1 });
    const far = { x: -2, y: p.y + 2, z: 0 };
    expect(judgeLine(read(far), best, lean(w, far, best))).toMatch(/ Try the right corner, and lower\.$/);
    // At the corner, too high: the height alone.
    const high = { ...corner, y: p.y + 2 };
    expect(judgeLine(read(high), best, lean(w, high, best))).toMatch(/ Try lower\.$/);
    // At the corner, at the spot's height: a shot the judge keeps, so no lean at all.
    expect(lean(w, corner, best)).toMatchObject({ corner: 'right', across: 0, up: 0 });
    expect(judgeLine(read(corner), best, lean(w, corner, best))).toMatch(/I would not change it\.$/);
    // Short at this pull: pull first, then the corner, no height.
    const short = pureShotAt(w, 'standard', far, 0.05, m);
    expect(short.reach).toBe(false);
    const line = judgeLine({ at: read(far, 0.05), reach: false, pull: 0.05, full: read(far) }, best, lean(w, far, best));
    expect(line).toMatch(/^At this pull it drops short\..* Try the right corner\.$/);
    expect(line).not.toMatch(/higher|lower|Wrong wall/);
    // A shot on that side wall itself (only off the screen, as a bot): along the wall, as before.
    const side = w.parts.find((q) => q.house && q.wall === 'right' && q.y < w.info.wallTop && q.z < w.info.interior.maxZ - 1.5 && q.z > w.info.interior.minZ + 1.5)!;
    const l = lean(w, side, best);
    expect(l).toMatchObject({ wall: null, on: 'right' });
    expect(l.corner).toBeUndefined();
  });
});
