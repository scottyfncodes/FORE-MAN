import { describe, expect, it } from 'vitest';
import { neverBot, perfectBot, playRound, tapBot } from '../src/golf/game/dynamite-bots';
import { DYNAMITE, dynamiteDef, dynamiteSetup, dynamiteStars } from '../src/golf/game/dynamite';
import { HOUSES } from '../src/golf/game/houses';
import type { StorageLike } from '../src/game/save';
import { TAUGHT_HITS, GOLF_SAVE_KEY, GOLF_SAVE_VERSION, GolfStore, normalizeGolfSave } from '../src/golf/save';
import { DYNAMITE_TUNING as T, comboMult, difficulty, gradeFor, makeThrow, pickKind, planSwing, stickAt, swipePower, trickFor, yawToHouse, zoneOf, type Throw, type ThrowKind } from '../src/golf/sim/dynamite';
import { DynamiteRound, type RoundEvent } from '../src/golf/sim/dynamite-round';
import { Rng } from '../src/golf/sim/math';
import { DT, type SimEvent } from '../src/golf/sim/world';

const h1 = HOUSES[0]!;
const h10 = HOUSES[9]!;
const AWAY: ThrowKind[] = ['lob', 'line', 'angled'];

interface Log {
  round: RoundEvent[];
  sim: SimEvent[];
}

/** Steps a round until `done` says so (or `seconds` run out), keeping every event. */
function play(round: DynamiteRound, done: (log: Log) => boolean, seconds = 30, log: Log = { round: [], sim: [] }): Log {
  for (let i = 0; i < seconds / DT && !round.over; i++) {
    round.step();
    const d = round.drain();
    log.round.push(...d.round);
    log.sim.push(...d.sim);
    if (done(log)) break;
  }
  return log;
}

/** A round on a house with no lead, stepped to the moment its first toss leaves the arm. */
function inFlight(h = h1, seed = 5): { round: DynamiteRound; th: Throw; log: Log } {
  const round = new DynamiteRound(dynamiteSetup(h, seed, { lead: 0 }));
  const log = play(round, () => round.phase === 'flight');
  return { round, th: round.current[0]!.th, log };
}

/** Steps until the stick in play is `age` seconds out of the arm. */
function until(round: DynamiteRound, age: number): void {
  play(round, () => (round.current[0]?.age ?? 0) >= age - 1e-9);
}

describe('the throws', () => {
  it('are the same for the same seed and different for another', () => {
    const range = new DynamiteRound(dynamiteSetup(h10, 1)).range;
    const deal = (seed: number): Throw[] => {
      const rng = new Rng(seed);
      return Array.from({ length: 40 }, (_, i) => makeThrow(rng, pickKind(rng, i / 39), i % 2 ? 1 : -1, range, 1));
    };
    expect(deal(7)).toEqual(deal(7));
    expect(deal(7)).not.toEqual(deal(8));
  });

  it('go away from the golfer, from the launcher beside them, and come down through the ring at a hittable height', () => {
    for (const h of [h1, HOUSES[4]!, h10]) {
      const range = new DynamiteRound(dynamiteSetup(h, 1)).range;
      const rng = new Rng(3);
      for (const kind of AWAY)
        for (let i = 0; i < 40; i++) {
          const tempo = 0.8 + rng.next() * 0.6;
          const th = makeThrow(rng, kind, i % 2 ? 1 : -1, range, tempo);
          const at = stickAt(th, th.tStar);
          const band = T.toss[kind as 'lob' | 'line' | 'angled'].hit;
          const msg = `${h.id} ${kind} ${tempo.toFixed(2)}`;
          // It leaves the launcher, a stride to the golfer's right, and flies toward the house.
          expect([th.x0, th.y0, th.z0], msg).toEqual([range.launcher.x, range.launcher.y, range.launcher.z]);
          expect(range.launcher.x - range.tee.x, msg).toBeGreaterThan(1);
          expect(th.vz, msg).toBeLessThan(0);
          // At the perfect moment it is over the ring, on its way down, between knee and head height.
          expect(at.z, msg).toBeCloseTo(range.zoneZ, 6);
          expect(at.vy, msg).toBeLessThan(0);
          expect(at.y, msg).toBeGreaterThanOrEqual(band[0] - 1e-6);
          expect(at.y, msg).toBeLessThanOrEqual(band[1] + 1e-6);
          // Never sooner than the floor, never above the camera's ceiling, and it lands after the ring.
          expect(th.tStar, msg).toBeGreaterThanOrEqual(T.toss.minReach - 1e-9);
          expect(th.end, msg).toBeGreaterThan(th.tStar + 0.1);
          for (let t = 0; t < th.end; t += 0.05) expect(stickAt(th, t).y, msg).toBeLessThanOrEqual(range.ceiling);
        }
    }
  });

  it('the ring is as wide as the stick travels in the ball’s flight, so the shadow touches it on the perfect swing', () => {
    const range = new DynamiteRound(dynamiteSetup(h1, 1)).range;
    const rng = new Rng(9);
    for (const kind of AWAY) {
      const th = makeThrow(rng, kind, 1, range, 1);
      const z = zoneOf(th);
      const swingAt = stickAt(th, th.tStar - T.swing.drive);
      expect(Math.hypot(swingAt.x - z.x, swingAt.z - z.z), kind).toBeCloseTo(z.ring, 2);
    }
  });

  it('an angled launch veers to its own side; a crosser flies trap to trap and is met over the middle', () => {
    const range = new DynamiteRound(dynamiteSetup(h10, 1)).range;
    const rng = new Rng(4);
    for (const side of [-1, 1] as const) {
      for (let i = 0; i < 20; i++) {
        const a = makeThrow(rng, 'angled', side, range, 1);
        expect((stickAt(a, a.tStar).x - (range.tee.x + 0.55)) * side).toBeGreaterThan(T.toss.angled.wide[0] - 0.46);
        const c = makeThrow(rng, 'crosser', side, range, 1);
        expect(c.x0).toBeCloseTo(side * range.trapX, 6);
        expect(Math.sign(c.vx)).toBe(-side);
        expect(stickAt(c, c.tStar).x).toBeCloseTo(0, 6);
        expect(c.z0).toBeCloseTo(range.planeZ, 6);
      }
    }
  });

  it('ramp: slow lobs first, then lines, angles and crossers; no tricks early', () => {
    const rng = new Rng(2);
    const count = (d: number): Record<ThrowKind, number> => {
      const n: Record<ThrowKind, number> = { lob: 0, line: 0, angled: 0, crosser: 0, crate: 0 };
      for (let i = 0; i < 400; i++) n[pickKind(rng, d)]++;
      return n;
    };
    expect(count(0)).toEqual({ lob: 400, line: 0, angled: 0, crosser: 0, crate: 0 });
    const late = count(1);
    for (const k of ['line', 'angled', 'crosser'] as const) expect(late[k], k).toBeGreaterThan(40);
    expect(late.lob).toBeLessThan(150);
    for (let i = 0; i < 400; i++) expect(trickFor(rng, 0.3)).toEqual({ fake: false, dud: false });
    let tricks = 0;
    for (let i = 0; i < 400; i++) {
      const t = trickFor(rng, 1);
      tricks += +t.fake + +t.dud;
    }
    expect(tricks).toBeGreaterThan(40);
    expect(difficulty(0, 0)).toBe(0);
    expect(difficulty(1, 1)).toBeGreaterThan(difficulty(1, 0));
  });

  it('crossers in a round alternate sides, and every throw is called on the launcher before it flies', () => {
    const round = new DynamiteRound({ ...dynamiteSetup(h10, 12, { lead: 0 }), throws: 30, target: 2 });
    const log = play(round, () => false, 120);
    const calls = log.round.filter((e): e is Extract<RoundEvent, { t: 'telegraph' }> => e.t === 'telegraph');
    const crossers = calls.filter((e) => e.kind === 'crosser').map((e) => e.side);
    expect(crossers.length).toBeGreaterThan(2);
    crossers.forEach((s, i) => expect(s).toBe(i % 2 ? 1 : -1));
    for (const c of calls) expect(c.launcher).toBe(c.kind !== 'crosser');
    // A throw always follows its own call.
    let open = 0;
    for (const e of log.round) {
      if (e.t === 'telegraph') open++;
      if (e.t === 'throw') expect(open--).toBe(1);
    }
  });
});

describe('the swing', () => {
  const range = new DynamiteRound(dynamiteSetup(h1, 1)).range;
  const th = makeThrow(new Rng(5), 'lob', 0, range, 1);
  const perfectAge = th.tStar - T.swing.drive;
  const S = T.swing;

  it('grades by timing: PERFECT, GOOD, SLICED, then a whiff', () => {
    expect(gradeFor(0)).toBe('perfect');
    expect(gradeFor(-S.perfect)).toBe('perfect');
    expect(gradeFor(S.perfect + 0.001)).toBe('good');
    expect(gradeFor(-S.good)).toBe('good');
    expect(gradeFor(S.good + 0.001)).toBe('sliced');
    expect(gradeFor(-S.slice)).toBe('sliced');
    expect(gradeFor(S.slice + 0.001)).toBeNull();
    const whiff = planSwing(th, perfectAge + S.slice + 0.02, {}, range);
    expect(whiff.hit).toBe(false);
    expect(whiff.shot).toBeNull();
  });

  it('a tap goes straight on the perfect moment, pulls early and pushes late, wider the further off', () => {
    const yaw = (off: number): number => planSwing(th, perfectAge + off, {}, range).shot!.yaw;
    const straight = yawToHouse(stickAt(th, th.tStar).x, stickAt(th, th.tStar).z, range);
    expect(yaw(0)).toBeCloseTo(straight, 6);
    expect(yaw(-0.07)).toBeLessThan(straight - 2);
    expect(yaw(0.07)).toBeGreaterThan(straight + 2);
    expect(yaw(-0.09)).toBeLessThan(yaw(-0.06));
    expect(yaw(0.13)).toBeGreaterThan(yaw(0.07) + 4);
  });

  it('a swipe sets the line (clamped to the house) and its speed sets the power', () => {
    const at = stickAt(th, th.tStar);
    const straight = yawToHouse(at.x, at.z, range);
    expect(planSwing(th, perfectAge, { yaw: straight + 11, power: 1 }, range).shot!.yaw).toBeCloseTo(straight + 11, 6);
    expect(planSwing(th, perfectAge, { yaw: straight - 80, power: 1 }, range).shot!.yaw).toBeCloseTo(straight - S.maxYaw, 6);
    expect(swipePower(0)).toBe(S.minPower);
    expect(swipePower(S.swipeHard + 1)).toBe(1);
    expect(swipePower(1.6)).toBeGreaterThan(swipePower(1.2));
    const soft = planSwing(th, perfectAge, { yaw: straight, power: 0.3 }, range).shot!;
    const hard = planSwing(th, perfectAge, { yaw: straight, power: 1 }, range).shot!;
    expect(hard.speed).toBeGreaterThan(soft.speed);
    expect(hard.pen).toBeGreaterThan(soft.pen);
  });

  it('the sweet spot: PERFECT is a flat rocket that punches deep, SLICED is a weak lob that comes down short', () => {
    const shot = (off: number) => planSwing(th, perfectAge + off, { yaw: 0, power: 1 }, range).shot!;
    const p = shot(0);
    const g = shot(0.07);
    const s = shot(0.14);
    expect([p.grade, g.grade, s.grade]).toEqual(['perfect', 'good', 'sliced']);
    expect(p.pitch).toBeLessThan(g.pitch);
    expect(g.pitch).toBeLessThan(s.pitch);
    expect(p.speed).toBeGreaterThan(g.speed);
    expect(p.pen).toBeGreaterThan(g.pen * 1.5);
    expect(s.pen).toBeLessThan(0.5);
    // A slice also strays: wider than any good hit gets.
    expect(Math.abs(s.yaw)).toBeGreaterThan(Math.abs(g.yaw) + 4);
  });
});

describe('the round', () => {
  it('is the same round for the same seed and the same swings', () => {
    const go = (): Played => {
      const r = playRound(dynamiteSetup(HOUSES[2]!, 77), perfectBot, 3);
      return { win: r.win, used: r.used, stats: r.stats };
    };
    expect(go()).toEqual(go());
  });

  it('the launcher gives its tell first: no swing until the stick leaves the arm, and one swing per throw', () => {
    const round = new DynamiteRound(dynamiteSetup(h1, 5, { lead: 0 }));
    play(round, () => round.phase === 'telegraph');
    expect(round.canSwing).toBe(false);
    expect(round.swing()).toBeNull();
    const log = play(round, () => round.phase === 'flight');
    expect(log.round.some((e) => e.t === 'throw')).toBe(true);
    expect(round.world.time).toBeCloseTo(T.launcher.tell, 1);
    expect(round.canSwing).toBe(true);
    expect(round.swing()).not.toBeNull();
    expect(round.canSwing).toBe(false);
    expect(round.swing()).toBeNull();
  });

  it('a flick steers the shot until the ball meets the stick, and not after; timing stays what it was', () => {
    const { round, th } = inFlight();
    until(round, th.tStar - T.swing.drive);
    const first = round.swing({ yaw: -8, power: 1 })!;
    expect(first.grade).toBe('perfect');
    const steered = round.steer({ yaw: 6, power: 0.9 })!;
    expect(steered.err).toBe(first.err);
    expect(steered.shot!.yaw).toBeCloseTo(6, 6);
    play(round, (l) => l.round.some((e) => e.t === 'hit'));
    expect(round.steer({ yaw: -12, power: 1 })).toBeNull();
    expect(round.plan!.shot!.yaw).toBeCloseTo(6, 6);
  });

  it('a tap is timed from the touch, not the lift', () => {
    const a = inFlight();
    const b = inFlight();
    const touch = a.th.tStar - T.swing.drive - 0.02;
    until(a.round, touch);
    until(b.round, touch + 0.06);
    const now = a.round.swing({})!;
    const lifted = b.round.swing({}, 0.06)!;
    // The same swing, to the step.
    expect(Math.abs(lifted.err - now.err)).toBeLessThanOrEqual(DT + 1e-9);
    expect(lifted.grade).toBe(now.grade);
  });

  it('a line on a weak point is aimed at it: the shot goes in at its height and depth', () => {
    const round = new DynamiteRound(dynamiteSetup(h1, 5));
    const r = round.range;
    const at = { x: r.tee.x + 0.55, z: r.zoneZ };
    expect(round.world.weak.length).toBe(DYNAMITE.h1!.weak);
    for (const w of round.world.weak) {
      const yaw = (Math.atan2(w.x - at.x, at.z - w.z) * 180) / Math.PI;
      expect(round.aimPoint(at.x, at.z, yaw), w.kind).toEqual({ y: w.y, depth: Math.max(0.1, r.wallZ - w.z) });
      // Off every line, it is not aimed at anything in particular.
      expect(round.aimPoint(at.x, at.z, 89).depth).toBeUndefined();
    }
  });

  it('a perfect, hard flick at the deep tank blows it from inside: weak point, depth bonus, a big jump on the bar', () => {
    const { round, th } = inFlight(h1, 5);
    const tank = round.world.weak.find((w) => w.kind === 'tank')!;
    const at = stickAt(th, th.tStar);
    until(round, th.tStar - T.swing.drive);
    round.swing({ yaw: (Math.atan2(tank.x - at.x, at.z - tank.z) * 180) / Math.PI, power: 1 });
    const log = play(round, (l) => l.round.some((e) => e.t === 'telegraph'), 8);
    expect(log.round.find((e) => e.t === 'hit')).toMatchObject({ grade: 'perfect', combo: 1 });
    expect(log.round.find((e) => e.t === 'weak')).toMatchObject({ kind: 'tank' });
    const deep = log.round.find((e): e is Extract<RoundEvent, { t: 'deep' }> => e.t === 'deep');
    expect(deep?.inside).toBe(true);
    expect(deep!.depth).toBeGreaterThan(0.3);
    expect(tank.alive).toBe(false);
    expect(round.stats).toMatchObject({ hits: 1, perfect: 1, inside: 1, weak: 1 });
    expect(round.world.demolition()).toBeGreaterThan(0.25);
  });

  it('the swing decides where it goes off: flicked left it blows left, flicked right it blows right', () => {
    const where = (yaw: number): number => {
      const { round, th } = inFlight(h1, 8);
      // Knock the weak points out of play so nothing locks the line.
      for (const w of round.world.weak) w.alive = false;
      until(round, th.tStar - T.swing.drive);
      round.swing({ yaw, power: 1 });
      const log = play(round, (l) => l.sim.some((e) => e.t === 'blast' && e.stick !== undefined), 6);
      return (log.sim.find((e) => e.t === 'blast' && e.stick !== undefined) as { x: number }).x;
    };
    const left = where(-14);
    const right = where(14);
    expect(left).toBeLessThan(-1);
    expect(right).toBeGreaterThan(1);
  });

  it('every hit moves the bar, even a near miss; the bar never goes back', () => {
    const round = new DynamiteRound(dynamiteSetup(HOUSES[3]!, 21, { lead: 0 }));
    const rng = new Rng(4);
    let last = 0;
    let plan: ReturnType<typeof tapBot.plan> = null;
    let hits = 0;
    let wasHit = false;
    while (!round.over && round.world.time < 90) {
      round.step();
      for (const e of round.drain().round) {
        if (e.t === 'throw') plan = (hits % 2 ? perfectBot : tapBot).plan(round, rng);
        if (e.t === 'telegraph') {
          // Each throw that was hit moved the bar before the next call.
          if (wasHit) expect(round.world.demolition()).toBeGreaterThan(last + 0.01);
          last = round.world.demolition();
          wasHit = false;
        }
        if (e.t === 'hit') {
          hits++;
          wasHit = true;
        }
      }
      expect(round.world.demolition()).toBeGreaterThanOrEqual(last - 1e-9);
      const s = round.current[0];
      if (plan && s && round.canSwing && s.age >= plan.at) {
        round.swing(plan.input);
        plan = null;
      }
    }
    expect(hits).toBeGreaterThan(2);
  });

  it('combo: every GOOD-or-better hit in a row multiplies; a miss resets it', () => {
    expect([1, 2, 3, 4, 5, 9].map(comboMult)).toEqual([1, 1.2, 1.4, 1.7, 2, 2]);
    const round = new DynamiteRound({ ...dynamiteSetup(h1, 5, { lead: 0 }), target: 2, throws: 5 });
    const combos: number[] = [];
    let n = 0;
    while (!round.over && round.world.time < 60) {
      round.step();
      for (const e of round.drain().round) {
        if (e.t === 'hit') combos.push(e.combo);
        if (e.t === 'unhit') combos.push(round.combo);
      }
      const s = round.current[0];
      // Perfect on throws 1, 2 and 4; throw 3 goes by.
      if (s && round.canSwing && round.thrown !== 3 && s.age >= s.th.tStar - T.swing.drive) {
        round.swing({});
        n++;
      }
    }
    expect(n).toBeGreaterThanOrEqual(3);
    expect(combos.slice(0, 4)).toEqual([1, 2, 0, 1]);
  });

  it('an unhit stick lands, smokes and burns out on the lawn; the next throw is called', () => {
    const { round, log } = inFlight(h1, 5);
    const stick = round.world.sticks[0]!;
    play(round, (l) => l.sim.some((e) => e.t === 'out'), 12, log);
    expect(log.sim.find((e) => e.t === 'out')).toMatchObject({ stick: stick.id, dud: false });
    // The round does not wait for it to burn out: the next call comes a beat after it lands.
    expect(log.round.filter((e) => e.t === 'telegraph').length).toBe(2);
    expect(log.sim.some((e) => e.t === 'blast')).toBe(false);
    expect(log.round.some((e) => e.t === 'unhit')).toBe(true);
    expect(round.world.demolition()).toBe(0);
  });

  it('a dud let go is given back; a fake swung at is a whiff that breaks the combo', () => {
    const round = new DynamiteRound(dynamiteSetup(h1, 5, { lead: 0 }));
    play(round, () => round.phase === 'telegraph');
    round.throwInPlay!.dud = true;
    const log = play(round, (l) => l.round.some((e) => e.t === 'free'), 12);
    expect(log.round.some((e) => e.t === 'free')).toBe(true);
    expect(round.thrown).toBe(0);
    expect(log.sim.some((e) => e.t === 'blast')).toBe(false);

    const faked = new DynamiteRound(dynamiteSetup(h1, 5, { lead: 0 }));
    play(faked, () => faked.phase === 'telegraph');
    Object.assign(faked, { fakeNext: true, combo: 2 });
    const f = play(faked, () => faked.phase === 'fake');
    expect(f.round.some((e) => e.t === 'fake')).toBe(true);
    expect(faked.canSwing).toBe(true);
    expect(faked.swing({})!.hit).toBe(false);
    expect(faked.combo).toBe(0);
    const after = play(faked, () => faked.phase === 'flight');
    expect(after.round.some((e) => e.t === 'throw')).toBe(true);
    // The real launch after a fake has already had its swing.
    expect(faked.canSwing).toBe(false);
  });

  it('the job done throws the crate: hit it for fireworks, let it go and the house still comes down', () => {
    const hit = playRound(dynamiteSetup(h1, 3), perfectBot);
    expect(hit.win).toBe(true);
    expect(hit.fireworks).toBe(true);
    const lazy = { name: 'skips-crate', plan: (r: DynamiteRound, rng: Rng) => (r.crate ? null : perfectBot.plan(r, rng)) };
    const missed = playRound(dynamiteSetup(h1, 3), lazy);
    expect(missed.win).toBe(true);
    expect(missed.fireworks).toBe(false);
    expect(missed.used).toBe(hit.used);
  });
});

interface Played {
  win: boolean;
  used: number;
  stats: unknown;
}

describe('down the street', () => {
  it('a perfect player clears every house inside par; a player who never swings clears none', () => {
    for (const h of HOUSES) {
      for (const seed of [1, 2]) {
        const r = playRound(dynamiteSetup(h, seed * 101), perfectBot, seed);
        expect(r.win, `${h.id} seed ${seed}`).toBe(true);
        expect(r.used, `${h.id} seed ${seed}`).toBeLessThanOrEqual(dynamiteDef(h).par);
      }
      expect(playRound(dynamiteSetup(h, 7), neverBot).win, h.id).toBe(false);
    }
  });

  it('tapping in time can win: a clean tap finds a target, and clears every house in budget', () => {
    for (const h of HOUSES) expect(playRound(dynamiteSetup(h, 303), tapBot, 3).win, h.id).toBe(true);
  });

  it('aiming pays: flicking at weak points beats tapping', () => {
    let aimed = 0;
    let tapped = 0;
    for (const h of [HOUSES[2]!, HOUSES[5]!])
      for (const seed of [1, 2, 3]) {
        const setup = { ...dynamiteSetup(h, seed * 31), throws: 16 };
        aimed += playRound(setup, perfectBot).used;
        tapped += playRound(setup, tapBot).used;
      }
    expect(aimed).toBeLessThan(tapped);
  });

  it('every house has a budget above its par and 1 to 3 weak points', () => {
    for (const h of HOUSES) {
      const d = dynamiteDef(h);
      expect(d.par, h.id).toBeLessThan(d.throws);
      expect(d.weak, h.id).toBeGreaterThanOrEqual(1);
      expect(d.weak, h.id).toBeLessThanOrEqual(3);
      expect(d.target, h.id).toBeGreaterThan(0.3);
      expect(d.target, h.id).toBeLessThan(0.8);
    }
  });

  it('stars: one for the job, two at par, three under it', () => {
    const par = dynamiteDef(h1).par;
    expect(dynamiteStars(h1, par - 1)).toBe(3);
    expect(dynamiteStars(h1, par)).toBe(2);
    expect(dynamiteStars(h1, par + 1)).toBe(1);
  });
});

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

describe('save v3', () => {
  const v2 = {
    version: 2,
    levels: { c1: { attempts: 4, completions: 2, bestStars: 3, bestScore: 1200, bestShots: 1 } },
    daily: { '2026-11-30': { attempts: 1, completions: 1, bestStars: 2, bestScore: 640, bestShots: 3 } },
    coached: true,
    campaign: { current: 'h4', reached: 5, houses: { h1: { shots: 0, done: true, bestIn: 2, found: [12, 40], bestChain: 3, stars: 3 }, h4: { shots: 2, done: false, bestIn: 0, found: [], bestChain: 1, stars: 0 } } },
    economy: { inventory: { power: 2, blast: 1 } },
  };

  it('migrates a v2 save: every bit of Classic progress kept, a fresh dynamite street added', () => {
    const mem = new Mem();
    mem.setItem('demo-day:save', '{"money":4200}');
    mem.setItem(GOLF_SAVE_KEY, JSON.stringify(v2));
    const store = new GolfStore(mem);
    expect(store.data.version).toBe(GOLF_SAVE_VERSION);
    expect(GOLF_SAVE_VERSION).toBe(3);
    expect(store.data.levels).toEqual(v2.levels);
    expect(store.data.daily).toEqual(v2.daily);
    expect(store.data.coached).toBe(true);
    expect(store.data.campaign).toEqual(v2.campaign);
    expect(store.data.economy.inventory).toMatchObject(v2.economy.inventory);
    expect(store.data.dynamite).toEqual({ current: 'h1', reached: 0, houses: {}, rounds: 0, taught: 0 });
    expect(store.dynOpen('h1')).toBe(true);
    expect(store.dynOpen('h2')).toBe(false);
    // Loading does not write, and the crew save is never touched.
    expect(JSON.parse(mem.getItem(GOLF_SAVE_KEY)!).version).toBe(2);
    expect(mem.getItem('demo-day:save')).toBe('{"money":4200}');
  });

  it('dynamite progress is its own: clearing a house opens the next and leaves Classic alone', () => {
    const mem = new Mem();
    mem.setItem(GOLF_SAVE_KEY, JSON.stringify(v2));
    const store = new GolfStore(mem);
    expect(store.dynStart(h1)).toBe(true);
    expect(store.dynStart(h1)).toBe(false);
    store.dynFailed(h1, { streak: 4, chain: 2 });
    expect(store.dynOpen('h2')).toBe(false);
    const next = store.dynComplete(h1, { used: 7, stars: 1, streak: 3, chain: 5 });
    expect(next?.id).toBe('h2');
    store.dynComplete(h1, { used: 5, stars: 3, streak: 2, chain: 1 });
    store.dynComplete(h1, { used: 9, stars: 1, streak: 1, chain: 1 });
    expect(store.dynRec('h1')).toEqual({ done: true, stars: 3, bestIn: 5, bestStreak: 4, bestChain: 5 });
    expect(store.dynStars).toBe(3);
    for (let i = 0; i < TAUGHT_HITS + 3; i++) store.dynTaught();
    const again = new GolfStore(mem);
    expect(again.data.dynamite).toEqual({ current: 'h1', reached: 1, houses: { h1: { done: true, stars: 3, bestIn: 5, bestStreak: 4, bestChain: 5 } }, rounds: 2, taught: TAUGHT_HITS });
    expect(again.data.campaign).toEqual(v2.campaign);
    expect(again.dynOpen('h2')).toBe(true);
    expect(again.dynOpen('h3')).toBe(false);
  });

  it('a damaged dynamite section is cleaned up field by field', () => {
    const n = normalizeGolfSave({ version: 3, dynamite: { current: 'h9', reached: 99, rounds: -3, taught: 400, houses: { h1: { done: 'yes', stars: 12, bestIn: -2, bestStreak: 'x' }, nope: { done: true } } } })!;
    expect(n.dynamite.reached).toBe(HOUSES.length - 1);
    expect(n.dynamite.current).toBe('h9');
    expect(n.dynamite.rounds).toBe(0);
    expect(n.dynamite.taught).toBe(TAUGHT_HITS);
    expect(n.dynamite.houses).toEqual({ h1: { done: false, stars: 3, bestIn: 0, bestStreak: 0, bestChain: 0 } });
  });
});
