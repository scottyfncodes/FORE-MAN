import { describe, expect, it } from 'vitest';
import { HOUSES, houseLevel } from '../src/golf/game/houses';
import { inspectNote, inspectShot, pickTarget, pureShotAt, reachableWeakPoints, reachableWeakPointsSteps, shotAt } from '../src/golf/game/solve';
import { STRIKE } from '../src/golf/sim/strike';
import { predict } from '../src/golf/sim/aim';
import { BALLS } from '../src/golf/sim/balls';
import { PartState } from '../src/golf/sim/parts';
import { Session } from '../src/golf/sim/session';
import { World, isRoofSection } from '../src/golf/sim/world';

// The caddie's spot is the game's guidance, shown only when asked: it has to mark a spot a
// shot from the tee can reach, chosen for what it does to the roof, and on the first house
// following it has to be enough to do the job.

const h1 = HOUSES[0] as (typeof HOUSES)[number];

const settle = (s: Session): void => {
  for (let i = 0; i < 6000 && s.phase !== 'aim'; i++) s.step();
};

describe('the caddie’s spot', () => {
  it('marks spots on the first house that the flight aimed at them actually touches first', () => {
    const s = new Session(houseLevel(h1), 7, { fastResolve: true });
    const lit = reachableWeakPoints(s.world, 3);
    expect(lit.length).toBeGreaterThan(0);
    for (const { part } of lit) {
      const p = s.world.parts[part]!;
      const c = predict(s.world, shotAt(s.world, 'standard', p, 1).shot).contact;
      expect(c, `weak point ${part} is reachable`).not.toBeNull();
      expect(Math.hypot(c!.px - p.x, c!.py - p.y, c!.pz - p.z)).toBeLessThan(1);
    }
  });

  it('a player who only ever shoots where the caddie points brings the first house down inside its budget', () => {
    const s = new Session(houseLevel(h1), 7, { fastResolve: true });
    while (s.shotsLeft > 0 && !s.completed) {
      const lit = reachableWeakPoints(s.world, 1);
      const bottle = s.world.parts.find((p) => p.volatile && p.state === PartState.Intact);
      const target = s.world.parts[lit[0]?.part ?? bottle?.id ?? 0]!;
      expect(s.fire(pureShotAt(s.world, 'standard', target, 1, s.mods()).shot)).toBe(true);
      settle(s);
    }
    expect(s.completed).toBe(true);
  });

  it('ranks spots by the roof sections they take, and on every house the first one takes roof', () => {
    for (const h of HOUSES) {
      const w = new World(h.spec, h.yard, 7);
      const lit = reachableWeakPoints(w, 3);
      expect(lit.length, h.id).toBeGreaterThan(0);
      expect(lit[0]!.roof, `${h.id}: the caddie's first spot takes no roof`).toBeGreaterThan(0);
      for (let i = 1; i < lit.length; i++) expect(lit[i - 1]!.roof, h.id).toBeGreaterThanOrEqual(lit[i]!.roof);
    }
  }, 60_000);

  it('the stepped search gives the same answer as the one-shot search', () => {
    const s = new Session(houseLevel(HOUSES[1]!), 7, { fastResolve: true });
    const job = reachableWeakPointsSteps(s.world, 3);
    let r = job.next();
    let steps = 0;
    while (!r.done) {
      r = job.next();
      steps++;
    }
    expect(steps).toBeGreaterThan(1);
    expect(r.value).toEqual(reachableWeakPoints(s.world, 3));
  });
});

describe('one prediction for Inspect and the caddie', () => {
  it('Inspect aimed at the caddie’s spot shows the same patch and the same roof sections the caddie claims, on every house', () => {
    for (const h of HOUSES) {
      const s = new Session(houseLevel(h), 7, { fastResolve: true });
      const w = s.world;
      const mods = s.mods();
      const spot = reachableWeakPoints(w, 1, mods)[0]!;
      const p = w.parts[spot.part]!;
      // Lined up the way the caddie means it: aimed off for the wind, read as a pure strike.
      const pr = predict(w, pureShotAt(w, 'standard', p, 1, mods).shot, mods);
      const seen = inspectShot(w, pr, BALLS.standard, mods.damage * STRIKE.punch);
      expect(seen.patch, h.id).toEqual(spot.patch);
      expect(seen.roof, h.id).toBe(spot.roof);
    }
  }, 60_000);

  it('forecasts without touching the house, and only ever adds to the support-and-overload projection', () => {
    const h3 = HOUSES[2]!;
    const w = new World(h3.spec, h3.yard, 7);
    const before = w.parts.map((p) => p.state);
    const load = Array.from(w.load);
    for (const lintel of w.parts.filter((p) => p.kind === 'lintel' && p.wall === 'front')) {
      const patch = w.punchPatch(lintel.id);
      const base = w.projectLoss(patch);
      const f = w.forecast(patch);
      for (const id of base.parts) expect(f.parts).toContain(id);
      expect(f.roof).toBeGreaterThanOrEqual(base.roof);
      for (const id of patch) expect(f.parts).not.toContain(id);
    }
    expect(w.parts.map((p) => p.state)).toEqual(before);
    expect(Array.from(w.load)).toEqual(load);
  });

  it('a gas bottle knocked out goes off: its blast takes the wall beside it and sets off the bottle in reach', () => {
    const h3 = HOUSES[2]!;
    const w = new World(h3.spec, h3.yard, 7);
    const [outside, inside] = w.parts.filter((p) => p.volatile).sort((a, b) => a.x - b.x || b.z - a.z);
    expect(Math.hypot(outside!.x - inside!.x, outside!.y - inside!.y, outside!.z - inside!.z)).toBeLessThan(outside!.volatile!);
    const f = w.forecast([outside!.id]);
    expect(w.projectLoss([outside!.id]).count).toBe(0);
    expect(f.parts).toContain(inside!.id);
    const wall = f.parts.map((id) => w.parts[id]!).filter((q) => q.house && q.kind === 'brick');
    expect(wall.length).toBeGreaterThan(5);
    for (const q of wall) expect(Math.hypot(q.x - outside!.x, q.z - outside!.z)).toBeLessThan(8);
  });

  it('reads a flight that first touches something other than the house with the rule the game applies there', () => {
    const s = new Session(houseLevel(HOUSES[1]!), 7, { fastResolve: true });
    const w = s.world;
    const pr = predict(w, shotAt(w, 'standard', { x: 0, y: 0.7, z: 0 }, 1).shot);
    const c = pr.contact!;
    expect(c.part.house).toBe(false);
    const seen = inspectShot(w, pr, BALLS.standard);
    expect(seen.hit).toBe('object');
    expect(seen.struck).toBe(c.part.id);
    expect(seen.patch).toEqual(w.impactPatch(c, pr.velocity!.x, pr.velocity!.y, pr.velocity!.z, BALLS.standard));
    const note = inspectNote(w, seen);
    expect(note.startsWith(`The ball hits the ${seen.label} first.`)).toBe(true);
    expect(note).not.toMatch(/aim at the house/i);
  });

  it('a shot that meets a gas bottle first shows that bottle going off and what its chain could take', () => {
    const s = new Session(houseLevel(HOUSES[2]!), 7, { fastResolve: true });
    const w = s.world;
    const bottle = w.parts.filter((p) => p.volatile && p.z > 0.2).sort((a, b) => a.x - b.x)[0]!;
    const pr = predict(w, shotAt(w, 'standard', bottle, 1, s.mods()).shot, s.mods());
    expect(pr.contact?.part.id).toBe(bottle.id);
    const seen = inspectShot(w, pr, BALLS.standard, s.mods().damage);
    expect(seen.hit).toBe('gas');
    expect(seen.patch).toContain(bottle.id);
    expect(seen.chained.length).toBeGreaterThan(0);
    expect(seen.threatened.some((id) => w.parts[id]!.volatile)).toBe(true);
    const note = inspectNote(w, seen);
    expect(note.startsWith('The ball hits a gas bottle first.')).toBe(true);
    expect(note).toMatch(/gas/);
  });

  it('keeps what the gas chain could take apart from what the structure alone brings down', () => {
    const s = new Session(houseLevel(HOUSES[2]!), 7, { fastResolve: true });
    const w = s.world;
    const spot = reachableWeakPoints(w, 1, s.mods())[0]!;
    const p = w.parts[spot.part]!;
    const seen = inspectShot(w, predict(w, pureShotAt(w, 'standard', p, 1, s.mods()).shot, s.mods()), BALLS.standard, s.mods().damage * STRIKE.punch);
    expect(seen.roofChained).toBe(spot.roofChained);
    expect(new Set([...seen.sure, ...seen.chained]).size).toBe(seen.threatened.length);
    expect(seen.chained.every((id) => !seen.sure.includes(id))).toBe(true);
    // h3's best spot only takes roof through the gas: Inspect says so, conditionally.
    expect(seen.roof).toBe(seen.roofChained);
    expect(inspectNote(w, seen)).toMatch(/If the gas goes, \d+ roof sections? could follow\./);
  });

  it('never asks for an aim at the house', () => {
    const w = new Session(houseLevel(HOUSES[0]!), 7).world;
    const none = inspectShot(w, null, BALLS.standard);
    expect(none.hit).toBe('none');
    for (const reach of [true, false]) expect(inspectNote(w, none, reach)).not.toMatch(/aim at the house/i);
  });
});

describe('reading the structure', () => {
  const h3 = HOUSES[2]!;

  it('counts the roof in sections: the decks of the main roof, not tiles and not the porch', () => {
    const w = new World(HOUSES[1]!.spec, HOUSES[1]!.yard);
    expect(w.roofSections()).toEqual({ down: 0, total: 6 });
    // A broken tile is not a section down.
    const tile = w.parts.find((p) => p.kind === 'tile')!;
    tile.state = PartState.Gone;
    expect(w.roofSections().down).toBe(0);
    const porch = w.parts.find((p) => p.tags.includes('porch-roof'))!;
    porch.state = PartState.Gone;
    expect(w.roofSections().down).toBe(0);
    w.parts.find(isRoofSection)!.state = PartState.Gone;
    expect(w.roofSections()).toEqual({ down: 1, total: 6 });
    expect(w.roofDown()).toBeCloseTo(1 / 6, 6);
  });

  it('projects a loss without touching the house, and following overload only ever adds to what has nothing under it', () => {
    const w = new World(h3.spec, h3.yard, 7);
    const before = w.parts.map((p) => p.state);
    const load = Array.from(w.load);
    const lintel = w.parts.find((p) => p.kind === 'lintel' && p.wall === 'front')!;
    const patch = w.punchPatch(lintel.id);
    const fixed = w.projectLoss(patch, 0);
    const deep = w.projectLoss(patch);
    expect(w.parts.map((p) => p.state)).toEqual(before);
    expect(Array.from(w.load)).toEqual(load);
    expect(fixed.count).toBe(w.fallIfRemoved(patch).count);
    expect(fixed.count).toBeGreaterThan(0);
    for (const id of fixed.parts) expect(deep.parts).toContain(id);
    expect(deep.count).toBeGreaterThanOrEqual(fixed.count);
    expect(deep.roof).toBeGreaterThanOrEqual(fixed.roof);
    for (const id of patch) expect(fixed.parts).not.toContain(id);
  });

  it('tells how much wall each roof section has left to lose', () => {
    const w = new World(h3.spec, h3.yard, 7);
    const fresh = w.roofMargins();
    expect(fresh).toHaveLength(6);
    for (const r of fresh) expect(r.margin).toBe(1);
    const deck = w.parts.find(isRoofSection)!;
    const wall = deck.groups[0]!;
    const need = deck.need![0]!;
    for (const id of wall.slice(0, wall.length - need)) w.parts[id]!.state = PartState.Gone;
    expect(w.roofMargins().find((r) => r.part === deck.id)!.margin).toBe(0);
  });
});

describe('aiming through an opening', () => {
  it('a touch through a window aims at the window, not the ground or the far wall behind it', () => {
    const w = new World(h1.spec, h1.yard, 7);
    const glass = w.parts.find((p) => p.kind === 'glass' && p.wall === 'front')!;
    // The pane is already broken: the ray goes in through an empty opening.
    glass.state = PartState.Gone;
    // From the aim camera's height behind the tee, through the middle of the opening and on down.
    const eye = { x: glass.x * 0.3, y: 3.9, z: w.info.tee.z + 6.9 };
    const len = Math.hypot(glass.x - eye.x, glass.y - eye.y, glass.z - eye.z);
    const ray = { ox: eye.x, oy: eye.y, oz: eye.z, dx: (glass.x - eye.x) / len, dy: (glass.y - eye.y) / len, dz: (glass.z - eye.z) / len };
    // What the old pick did: the first solid thing along the ray, which is deep inside the house.
    let naive = { x: 0, y: 0, z: 0 };
    for (let k = 1; k < 90; k += 0.08) {
      const x = ray.ox + ray.dx * k;
      const y = ray.oy + ray.dy * k;
      const z = ray.oz + ray.dz * k;
      if (y <= 0.05 || w.contactAt(x, y, z, 0.03)) {
        naive = { x, y, z };
        break;
      }
    }
    expect(naive.z, 'the ray really does go in through the opening').toBeLessThan(w.info.interior.maxZ - 1);
    const t = pickTarget(w, ray)!;
    expect(t).not.toBeNull();
    expect(t.y, 'aims at the opening, not the ground').toBeGreaterThan(glass.y - glass.hy - 0.1);
    expect(Math.abs(t.x - glass.x)).toBeLessThan(glass.hx + 0.1);
    expect(Math.abs(t.z - glass.z)).toBeLessThan(0.35);
    // A full pull at that point flies in through the opening: the first thing it touches is inside.
    const c = predict(w, shotAt(w, 'standard', t, 1).shot).contact;
    expect(!c || c.pz < glass.z - 0.1, `first contact at z ${c?.pz.toFixed(2)} is the front wall`).toBe(true);
  });

  it('a touch on solid wall still aims at the wall', () => {
    const w = new World(h1.spec, h1.yard, 7);
    const brick = w.parts.find((p) => p.kind === 'brick' && p.wall === 'front' && p.y > 1 && p.y < 1.4 && Math.abs(p.x + 3) < 0.4)!;
    const eye = { x: 0, y: 3.9, z: w.info.tee.z + 6.9 };
    const len = Math.hypot(brick.x - eye.x, brick.y - eye.y, brick.z - eye.z);
    const t = pickTarget(w, { ox: eye.x, oy: eye.y, oz: eye.z, dx: (brick.x - eye.x) / len, dy: (brick.y - eye.y) / len, dz: (brick.z - eye.z) / len })!;
    expect(Math.hypot(t.x - brick.x, t.y - brick.y)).toBeLessThan(0.6);
    expect(t.z).toBeGreaterThan(brick.z);
  });
});
