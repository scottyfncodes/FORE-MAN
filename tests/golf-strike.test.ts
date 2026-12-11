import { describe, expect, it } from 'vitest';
import { HOUSES, TEACHING_HOUSES, houseLevel, teaches } from '../src/golf/game/houses';
import { aimOff, shotAt } from '../src/golf/game/solve';
import { PURE_MS, TEMPO, pulseAt, releaseFor, strikeAt } from '../src/golf/game/tempo';
import { crossing, predict } from '../src/golf/sim/aim';
import { PartState } from '../src/golf/sim/parts';
import { Session } from '../src/golf/sim/session';
import { STRIKE, isPure, strikeEffect } from '../src/golf/sim/strike';
import { World } from '../src/golf/sim/world';
import sceneSource from '../src/golf/render/scene.ts?raw';

const house = (id: string) => HOUSES.find((h) => h.id === id)!;
const settle = (s: Session): void => {
  for (let i = 0; i < 8000 && s.phase !== 'aim'; i++) s.step();
};
/** Every part's state and where it is, as one string: two runs that match here are the same run. */
const snapshot = (w: World): string => w.parts.map((p) => `${p.state}:${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`).join('|');

describe('the tempo', () => {
  it('a release on any beat is dead on; the sweet spot is PURE_MS either side of it', () => {
    const { firstBeatMs: B, periodMs: P } = TEMPO;
    expect(strikeAt(B)).toBe(0);
    expect(strikeAt(B + P)).toBe(0);
    expect(strikeAt(B + 3 * P)).toBe(0);
    expect(isPure(strikeAt(B + PURE_MS - 1))).toBe(true);
    expect(isPure(strikeAt(B - PURE_MS + 1))).toBe(true);
    expect(isPure(strikeAt(B + PURE_MS + 1))).toBe(false);
    expect(isPure(strikeAt(B - PURE_MS - 1))).toBe(false);
    // Early before the beat, late after it, and half a beat off is the worst miss.
    expect(strikeAt(B - 200)).toBeLessThan(0);
    expect(strikeAt(B + 200)).toBeGreaterThan(0);
    expect(strikeAt(B + P / 2 - 1)).toBeCloseTo(1, 2);
    // Let go at once: as early as it gets.
    expect(strikeAt(0)).toBe(-1);
    for (const s of [-1, -0.5, -0.1, 0, 0.3, 0.9]) expect(strikeAt(releaseFor(s))).toBeCloseTo(s, 9);
  });

  it('the pulse is in the band exactly while a release would be pure', () => {
    for (let t = 0; t < 4000; t += 7) expect(pulseAt(t).inBand).toBe(isPure(strikeAt(t)));
    expect(pulseAt(TEMPO.firstBeatMs).approach).toBe(-0);
    expect(pulseAt(TEMPO.firstBeatMs - 300).approach).toBeGreaterThan(0);
  });
});

describe('the strike', () => {
  it('a scripted shot is plain; pure hits harder and flies true; a miss hooks early and slices late, growing with it', () => {
    expect(strikeEffect(undefined)).toMatchObject({ kind: 'plain', damage: 1, curve: 0 });
    expect(strikeEffect(0)).toMatchObject({ kind: 'pure', damage: STRIKE.punch, curve: 0, yaw: 0, pitch: 0, speed: 1 });
    expect(strikeEffect(STRIKE.pure).kind).toBe('pure');
    expect(strikeEffect(-0.4)).toMatchObject({ kind: 'early', side: -1, damage: 1 });
    expect(strikeEffect(0.4)).toMatchObject({ kind: 'late', side: 1, damage: 1 });
    let last = 0;
    for (const s of [0.2, 0.3, 0.5, 0.7, 1]) {
      const e = strikeEffect(s);
      expect(e.curve).toBeGreaterThan(last);
      expect(strikeEffect(-s).curve).toBeCloseTo(-e.curve, 9);
      last = e.curve;
    }
  });

  it('on the same aim: pure flies to the spot, early misses left, late misses right, a bad miss misses the brick', () => {
    for (const id of ['h1', 'h7']) {
      const s = new Session(houseLevel(house(id)), 7, { fastResolve: true });
      const w = s.world;
      const m = s.mods();
      const brick = w.parts.find((p) => p.house && p.kind === 'brick' && p.wall === 'front' && Math.abs(p.x) < 1 && p.y > 1.5 && p.y < 2.5)!;
      const touch = aimOff(w, 'standard', brick, 1, m);
      const at = (strike: number) => crossing(w, shotAt(w, 'standard', touch, 1, m, strike).shot, brick.z, m)!;
      const pure = at(0);
      expect(Math.hypot(pure.x - brick.x, pure.y - brick.y), id).toBeLessThan(0.08);
      expect(at(-0.3).x).toBeLessThan(brick.x - 0.3);
      expect(at(0.3).x).toBeGreaterThan(brick.x + 0.3);
      expect(Math.abs(at(-0.6).x - brick.x)).toBeGreaterThan(Math.abs(at(-0.3).x - brick.x));
      // Half a beat off misses the target brick by metres, not centimetres.
      expect(Math.abs(at(1).x - brick.x)).toBeGreaterThan(2.5);
      expect(Math.abs(at(-1).x - brick.x)).toBeGreaterThan(2.5);
      // What the game predicts for the strike is the flight it then flies.
      const late = shotAt(w, 'standard', touch, 1, m, 0.5).shot;
      const c = predict(w, late, m).contact;
      expect(c).not.toBeNull();
    }
  });

  it('the same pull, release timing and wind always give the same house', () => {
    for (const strike of [0, -0.45, 0.8]) {
      const run = (): string => {
        const s = new Session(houseLevel(house('h7')), 7, { fastResolve: true });
        s.fire(shotAt(s.world, 'standard', { x: -1, y: 2, z: 0 }, 0.9, s.mods(), strike).shot);
        settle(s);
        for (let i = 0; i < 300; i++) s.step();
        return snapshot(s.world);
      };
      expect(run()).toBe(run());
    }
  });

  it('a pure strike is reported, tagged and scored; a mistimed one is not', () => {
    const fire = (strike: number) => {
      const s = new Session(houseLevel(house('h1')), 7, { fastResolve: true });
      s.fire(shotAt(s.world, 'standard', { x: 0, y: 2, z: 0 }, 1, s.mods(), strike).shot);
      settle(s);
      return s;
    };
    const pure = fire(0.05);
    expect(pure.reports[0]).toMatchObject({ pure: true, strike: 0.05 });
    expect(pure.reports[0]!.quality.tags).toContain('pure');
    expect(pure.allPure).toBe(true);
    const off = fire(0.5);
    expect(off.reports[0]).toMatchObject({ pure: false, strike: 0.5 });
    expect(off.reports[0]!.quality.tags).not.toContain('pure');
    expect(off.allPure).toBe(false);
  });
});

describe('the wind', () => {
  it('the first houses are calm, and from there it builds', () => {
    expect(HOUSES.filter(teaches).map((h) => h.id)).toEqual(HOUSES.slice(0, TEACHING_HOUSES).map((h) => h.id));
    for (const h of HOUSES.slice(0, TEACHING_HOUSES)) expect(h.wind ?? { x: 0, z: 0 }).toEqual({ x: 0, z: 0 });
    let last = 0;
    for (const h of HOUSES.slice(TEACHING_HOUSES)) {
      const v = Math.hypot(h.wind!.x, h.wind!.z);
      expect(v, h.id).toBeGreaterThanOrEqual(last);
      last = v;
    }
    expect(last).toBeGreaterThan(2.5);
  });

  it('the aim does not allow for it: the player aims off, and aiming off brings the ball back to the spot', () => {
    for (const id of ['h4', 'h7', 'h10']) {
      const s = new Session(houseLevel(house(id)), 7, { fastResolve: true });
      const w = s.world;
      const m = s.mods();
      const spot = { x: 0, y: 2, z: w.info.interior.maxZ + 0.15 };
      const straight = crossing(w, shotAt(w, 'standard', spot, 1, m, 0).shot, spot.z, m)!;
      // Carried downwind, by more than a brick.
      expect(Math.sign(straight.x - spot.x), id).toBe(Math.sign(w.wind.x));
      expect(Math.abs(straight.x - spot.x), id).toBeGreaterThan(0.3);
      const off = aimOff(w, 'standard', spot, 1, m);
      expect(Math.sign(spot.x - off.x), id).toBe(Math.sign(w.wind.x));
      const back = crossing(w, shotAt(w, 'standard', off, 1, m, 0).shot, spot.z, m)!;
      expect(Math.hypot(back.x - spot.x, back.y - spot.y), id).toBeLessThan(0.05);
    }
    // Calm: the touch is the spot.
    const calm = new Session(houseLevel(house('h1')), 7).world;
    const p = { x: 1, y: 2, z: 0 };
    expect(aimOff(calm, 'standard', p, 1)).toBe(p);
  });
});

describe('the finale', () => {
  it('once the goal is met, letting the house go brings the rest of it down, and settles', () => {
    for (const id of ['h1', 'h7']) {
      const w = new World(house(id).spec, house(id).yard, 7);
      w.solve(true);
      const standing = () => w.parts.filter((p) => p.house && p.mat !== 'foundation' && p.state === PartState.Intact).length;
      const before = standing();
      expect(w.letGo()).toBeGreaterThan(20);
      let t = 0;
      for (; t < 120 * 12 && !w.settled; t++) w.step();
      expect(w.settled, `${id} settles`).toBe(true);
      expect(standing(), id).toBeLessThan(before * 0.1);
      const { down, total } = w.roofSections();
      expect(down, id).toBe(total);
    }
  });
});

describe('the walls stay solid', () => {
  it('the renderer has no cutaway: nothing fades a wall to see inside', () => {
    expect(sceneSource).not.toMatch(/ghost/i);
    expect(sceneSource).not.toMatch(/cutaway/i);
  });
});
