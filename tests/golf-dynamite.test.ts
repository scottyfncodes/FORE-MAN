import { describe, expect, it } from 'vitest';
import { apexBot, exactBot, neverBot, perfectBot, playRound } from '../src/golf/game/dynamite-bots';
import { DYNAMITE, dynamiteDef, dynamiteSetup, dynamiteStars } from '../src/golf/game/dynamite';
import { HOUSES, roofTotal } from '../src/golf/game/houses';
import type { StorageLike } from '../src/game/save';
import { TAUGHT_HITS, GOLF_SAVE_KEY, GOLF_SAVE_VERSION, GolfStore, normalizeGolfSave } from '../src/golf/save';
import { BALLS } from '../src/golf/sim/balls';
import { DOUBLE_FROM, DRIVE_FAST, MIN_AIR, STICK_REACH, driveTime, intercept, makeDouble, makeThrow, pickKind, stickAt, type Throw, type ThrowKind } from '../src/golf/sim/dynamite';
import { DynamiteRound } from '../src/golf/sim/dynamite-round';
import { Rng } from '../src/golf/sim/math';
import { PartState } from '../src/golf/sim/parts';
import { DT, World, type SimEvent } from '../src/golf/sim/world';

const h1 = HOUSES[0]!;
const h10 = HOUSES[9]!;
const still = (x: number, y: number): Throw => ({ kind: 'lob', side: -1, x0: x, y0: y, vx: 0, vy: 0, g: 0, t1: 60, end: 60, vx2: 0, vy2: 0 });
const KINDS: ThrowKind[] = ['lob', 'crosser', 'riser', 'skipper'];

function run(w: World, seconds: number): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < seconds / DT; i++) {
    w.step();
    out.push(...w.drainEvents());
  }
  return out;
}

describe('the throws', () => {
  it('are the same for the same seed and different for another', () => {
    const range = new DynamiteRound(dynamiteSetup(h10, 1)).range;
    const deal = (seed: number): Throw[] => {
      const rng = new Rng(seed);
      return Array.from({ length: 40 }, (_, i) => makeThrow(rng, pickKind(rng, 0.6, i / 39), i % 2 ? 1 : -1, range, 1));
    };
    expect(deal(7)).toEqual(deal(7));
    expect(deal(7)).not.toEqual(deal(8));
  });

  it('stay in the air long enough to hit, at any tempo, on every house', () => {
    for (const h of [h1, HOUSES[4]!, h10]) {
      const range = new DynamiteRound(dynamiteSetup(h, 1)).range;
      const rng = new Rng(3);
      for (const kind of KINDS)
        for (let i = 0; i < 60; i++) {
          const th = makeThrow(rng, kind, i % 2 ? 1 : -1, range, 0.8 + rng.next() * 0.6);
          expect(th.end, `${h.id} ${kind}`).toBeGreaterThanOrEqual(MIN_AIR - 1e-9);
          // A full swing let go the moment the stick leaves the arm still leaves 0.7 s to choose in.
          expect(th.end - DRIVE_FAST, `${h.id} ${kind}`).toBeGreaterThanOrEqual(0.7);
          // It leaves from its own trap, crosses toward the other side and never leaves the lot.
          expect(Math.sign(th.vx)).toBe(-th.side);
          expect(Math.abs(stickAt(th, th.end).x)).toBeLessThan(15.5);
          for (let t = 0; t < th.end; t += 0.05) expect(stickAt(th, t).y).toBeLessThanOrEqual(range.ceiling);
        }
    }
  });

  it('a skipper skips once off the lawn and a double crosses in the middle', () => {
    const range = new DynamiteRound(dynamiteSetup(h10, 1)).range;
    const rng = new Rng(11);
    const sk = makeThrow(rng, 'skipper', -1, range, 1);
    expect(stickAt(sk, sk.t1 - 0.01).skipped).toBe(false);
    expect(stickAt(sk, sk.t1 + 0.05).skipped).toBe(true);
    expect(stickAt(sk, sk.t1 + 0.05).vy).toBeGreaterThan(0);
    const [a, b] = makeDouble(rng, range, 1);
    const t = Math.abs(a.x0 / a.vx);
    expect(stickAt(a, t).x).toBeCloseTo(0, 6);
    expect(stickAt(b, t).x).toBeCloseTo(0, 6);
    expect(Math.abs(stickAt(a, t).y - stickAt(b, t).y)).toBeLessThan(STICK_REACH);
  });
});

describe('the swing', () => {
  it('passes through the planted spot at any power, in the promised time', () => {
    for (const h of [h1, HOUSES[3]!, h10]) {
      for (const power of [0, 0.4, 1]) {
        for (const [x, y] of [[-6, 1], [0, 4], [5, 14]] as Array<[number, number]>) {
          const round = new DynamiteRound(dynamiteSetup(h, 2));
          const w = round.world;
          w.toss(still(40, 40), round.range.planeZ);
          const b = w.drive(x, y, power, round.range.planeZ);
          let t = 0;
          while (b.z > round.range.planeZ && t < 2) {
            w.step();
            t += DT;
          }
          expect(b.crossX, `${h.id} ${power}`).toBeCloseTo(x, 1);
          expect(b.crossY, `${h.id} ${power}`).toBeCloseTo(y, 1);
          expect(Math.abs(t - driveTime(power))).toBeLessThanOrEqual(DT + 1e-9);
        }
      }
    }
    expect(driveTime(1)).toBeCloseTo(0.28);
    expect(driveTime(0)).toBeCloseTo(0.56);
  });

  it('never tunnels through a stick at top speed, wherever in the step the two meet', () => {
    // House 10 has the longest drive: about 95 m/s at a full pull, most of a metre a step.
    const probe = new DynamiteRound(dynamiteSetup(h10, 2));
    const far = probe.world.drive(0, 6, 1, probe.range.planeZ);
    expect(Math.hypot(far.vx, far.vy, far.vz) * DT).toBeGreaterThan(0.7);
    expect(BALLS.driver.radius * 2).toBeLessThan(Math.hypot(far.vx, far.vy, far.vz) * DT);
    let hits = 0;
    let n = 0;
    for (let lag = 0; lag < 12; lag++) {
      for (const off of [0, 0.15, 0.4, STICK_REACH - 0.04]) {
        const round = new DynamiteRound(dynamiteSetup(h10, 2));
        const w = round.world;
        // The stick crosses at 14 m/s; the ball is aimed where it will be, a little off its middle.
        const th: Throw = { kind: 'crosser', side: -1, x0: -9, y0: 4, vx: 14, vy: 0, g: 0, t1: 9, end: 9, vx2: 0, vy2: 0 };
        w.toss(th, round.range.planeZ);
        // Start the swing part-way through a step's worth of stick travel, so the meeting falls anywhere inside a step.
        for (let i = 0; i < 30; i++) w.step();
        const lead = stickAt(th, 30 * DT + driveTime(1) + (lag / 12) * DT);
        w.drive(lead.x, lead.y + off, 1, round.range.planeZ);
        n++;
        if (run(w, 0.6).some((e) => e.t === 'stickHit')) hits++;
      }
    }
    expect(hits).toBe(n);
  });

  it('a wide ball goes past, reports where it crossed, and the intercept says where to aim', () => {
    const round = new DynamiteRound(dynamiteSetup(h1, 2));
    const w = round.world;
    const th = makeThrow(new Rng(5), 'lob', -1, round.range, 1);
    w.toss(th, round.range.planeZ);
    run(w, 0.5);
    const aim = intercept(th, 0.5, 1);
    w.drive(aim.x + 2, aim.y, 1, round.range.planeZ);
    const ev = run(w, 0.5);
    expect(ev.some((e) => e.t === 'stickHit')).toBe(false);
    const pass = ev.find((e) => e.t === 'pass');
    expect(pass && pass.t === 'pass' && pass.x).toBeCloseTo(aim.x + 2, 1);
  });
});

describe('the hit', () => {
  it('grades by how close to the middle, and a clip goes off a beat later along the ball’s line', () => {
    const grade = (off: number): { ev: SimEvent[]; w: World; plane: number } => {
      const round = new DynamiteRound(dynamiteSetup(h1, 2));
      const w = round.world;
      w.toss(still(0, 9), round.range.planeZ);
      w.drive(off, 9, 1, round.range.planeZ);
      return { ev: run(w, 1.2), w, plane: round.range.planeZ };
    };
    const g = (off: number): string => {
      const e = grade(off).ev.find((x) => x.t === 'stickHit');
      return e && e.t === 'stickHit' ? e.grade : 'none';
    };
    expect(g(0.05)).toBe('dead');
    expect(g(0.35)).toBe('solid');
    expect(g(0.62)).toBe('clipped');
    expect(g(0.9)).toBe('none');
    const reach = (off: number): number => {
      const b = grade(off).ev.find((x) => x.t === 'blast');
      return b && b.t === 'blast' ? b.r : 0;
    };
    expect(reach(0.05)).toBeGreaterThan(reach(0.35));
    expect(reach(0.35)).toBeGreaterThan(reach(0.62));
    // A solid hit reaches twice as far as a gas bottle.
    expect(reach(0.35)).toBeCloseTo(4.4, 5);
    const clip = grade(0.62);
    const hitAt = clip.ev.findIndex((e) => e.t === 'stickHit');
    const blast = clip.ev.find((e) => e.t === 'blast');
    expect(clip.ev.slice(0, hitAt + 1).some((e) => e.t === 'blast')).toBe(false);
    // Knocked toward the house before it goes.
    expect(blast && blast.t === 'blast' && blast.z).toBeLessThan(clip.plane - 0.5);
  });

  it('a harder hit and a longer streak make a bigger blast', () => {
    const r = (power: number, boost: number): number => {
      const round = new DynamiteRound(dynamiteSetup(h1, 2));
      const w = round.world;
      w.stickBoost = boost;
      w.toss(still(0, 9), round.range.planeZ);
      w.drive(0.3, 9, power, round.range.planeZ);
      const b = run(w, 1).find((x) => x.t === 'blast');
      return b && b.t === 'blast' ? b.r : 0;
    };
    expect(r(1, 1)).toBeGreaterThan(r(0.2, 1));
    expect(r(1, 1.2)).toBeGreaterThan(r(1, 1));
  });

  it('chains: a blast lights the sticks and the gas bottles in reach, and a bottle lights a stick', () => {
    const round = new DynamiteRound(dynamiteSetup(h10, 2));
    const w = round.world;
    const bottle = w.parts.find((p) => p.volatile && p.z > 0)!;
    const z = round.range.planeZ;
    // One stick over the bottle, a second in reach of the first, a third only in reach of the bottle.
    w.toss(still(bottle.x + 1.5, 2.6), z);
    w.toss(still(bottle.x + 4.5, 4.5), z);
    w.toss(still(bottle.x - 1.2, 0.5), z);
    w.drive(bottle.x + 1.5, 2.6, 1, z);
    const ev = run(w, 1.5);
    const blasts = ev.filter((e) => e.t === 'blast');
    expect(blasts.filter((e) => e.t === 'blast' && e.stick !== undefined)).toHaveLength(3);
    expect(blasts.some((e) => e.t === 'blast' && e.stick === undefined)).toBe(true);
    expect(bottle.state).not.toBe(PartState.Intact);
    // After a short fuse, not all at once.
    const first = ev.findIndex((e) => e.t === 'blast');
    expect(ev.slice(first + 1).findIndex((e) => e.t === 'blast')).toBeGreaterThan(0);
    expect(w.activeSticks).toBe(0);
  });

  it('a miss carries on into the house: a patch like a standard ball, and never a blast', () => {
    const round = new DynamiteRound(dynamiteSetup(h1, 2));
    const w = round.world;
    w.toss(still(-7, 12), round.range.planeZ);
    w.drive(2.4, 2.2, 1, round.range.planeZ);
    const ev = run(w, 3);
    expect(ev.some((e) => e.t === 'blast')).toBe(false);
    expect(ev.some((e) => e.t === 'pass')).toBe(true);
    const broke = ev.filter((e) => e.t === 'break' && e.cause === 'ball').length;
    expect(broke).toBeGreaterThanOrEqual(1);
    // The same wall from a Classic standard ball at a good pull, for scale.
    const classic = new World(dynamiteSetup(h1, 2).spec, dynamiteSetup(h1, 2).yard, 2);
    classic.launch({ ball: 'standard', yaw: 6.5, pitch: 9, power: 0.85 });
    const ref = run(classic, 3).filter((e) => e.t === 'break' && e.cause === 'ball').length;
    expect(ref).toBeGreaterThanOrEqual(1);
    expect(broke).toBeLessThanOrEqual(ref * 3 + 4);
  });

  it('an unhit stick is a dud: no blast, nothing broken', () => {
    const round = new DynamiteRound(dynamiteSetup(h1, 2));
    const w = round.world;
    w.toss(makeThrow(new Rng(4), 'lob', -1, round.range, 1), round.range.planeZ);
    const ev = run(w, 5);
    expect(ev.filter((e) => e.t === 'dud')).toHaveLength(1);
    expect(ev.some((e) => e.t === 'blast' || e.t === 'break')).toBe(false);
  });
});

describe('the round', () => {
  it('is the same round for the same seed and the same swings', () => {
    const a = playRound(dynamiteSetup(HOUSES[2]!, 42), perfectBot);
    const b = playRound(dynamiteSetup(HOUSES[2]!, 42), perfectBot);
    expect(a).toEqual(b);
    expect(playRound(dynamiteSetup(HOUSES[2]!, 44), perfectBot)).not.toEqual(a);
  });

  it('an exact intercept hits every throw, on the first house and the last', () => {
    for (const h of [h1, h10]) {
      for (const seed of [1, 2, 3]) {
        // A job that cannot be finished, so the whole budget is thrown.
        const r = playRound({ ...dynamiteSetup(h, seed), need: 99 }, exactBot);
        expect(r.stats.hits, `${h.id} seed ${seed}`).toBe(r.stats.throws);
        expect(r.stats.throws).toBe(DYNAMITE[h.id]!.throws);
      }
    }
  });

  it('throws alternate strictly left and right, each called before it flies', () => {
    const round = new DynamiteRound({ ...dynamiteSetup(h1, 9), need: 99 });
    const sides: number[] = [];
    let called = 0;
    let lastCall = 0;
    while (!round.over) {
      round.step();
      for (const e of round.drain().round) {
        if (e.t === 'telegraph') {
          called++;
          lastCall = round.world.time;
        }
        if (e.t === 'throw') {
          sides.push(e.side);
          expect(round.world.time - lastCall).toBeGreaterThanOrEqual(0.6 - DT);
        }
      }
    }
    expect(called).toBe(sides.length);
    expect(sides).toEqual(sides.map((_, i) => (i % 2 ? 1 : -1)));
  });

  it('builds a streak, throws a double from streak three, and a miss resets it', () => {
    const round = new DynamiteRound({ ...dynamiteSetup(h10, 5), need: 99 });
    const seen: Array<{ double: boolean; streak: number }> = [];
    let missNext = false;
    let after = -1;
    while (!round.over && seen.length < 7) {
      round.step();
      for (const e of round.drain().round) {
        if (e.t === 'throw') {
          seen.push({ double: e.double, streak: round.streak });
          missNext = seen.length === 5;
        }
        if (e.t === 'miss') after = round.streak;
      }
      const s = round.current[0];
      if (s && round.canSwing && s.age > 0.4) {
        const aim = intercept(s.th, s.age, 1);
        if (round.double) {
          const o = round.current[1]!;
          const t = Math.abs(s.th.x0 / s.th.vx);
          if (s.age < t - driveTime(1)) continue;
          round.swing(0, (stickAt(s.th, t).y + stickAt(o.th, t).y) / 2, 1);
        } else round.swing(aim.x + (missNext ? 3 : 0), aim.y, 1);
      }
    }
    expect(seen.slice(0, 3).every((x) => !x.double)).toBe(true);
    expect(seen[3]).toEqual({ double: true, streak: DOUBLE_FROM });
    // Never two doubles running, and the swing at the crossing took both sticks.
    expect(seen[4]!.double).toBe(false);
    expect(seen[4]!.streak).toBe(DOUBLE_FROM + 1);
    expect(after).toBe(0);
    expect(seen[5]).toEqual({ double: false, streak: 0 });
    expect(round.stats.chain).toBeGreaterThanOrEqual(2);
  });

  it('only one swing per throw, and none with nothing in the air', () => {
    const round = new DynamiteRound(dynamiteSetup(h1, 5));
    expect(round.swing(0, 5, 1)).toBe(false);
    while (round.phase !== 'flight') round.step();
    expect(round.swing(8, 20, 1)).toBe(true);
    expect(round.swing(0, 5, 1)).toBe(false);
    expect(round.world.balls).toHaveLength(1);
  });

  it('out of throws short of the job is a fail; the bot that never swings fails every house', () => {
    for (const h of HOUSES) {
      const r = playRound(dynamiteSetup(h, 3), neverBot);
      expect(r.win, h.id).toBe(false);
      expect(r.used).toBe(DYNAMITE[h.id]!.throws);
      expect(r.stats.hits).toBe(0);
    }
  });

  it('the job done inside the budget throws the crate: hit it for fireworks, miss it and the house still comes down', () => {
    for (const hit of [true, false]) {
      const round = new DynamiteRound(dynamiteSetup(h1, 12));
      let crate = false;
      let end: boolean | undefined;
      let plan: ReturnType<typeof perfectBot.plan> = null;
      const rng = new Rng(1);
      while (!round.over) {
        round.step();
        for (const e of round.drain().round) {
          if (e.t === 'throw') {
            if (e.crate) crate = true;
            plan = e.crate && !hit ? null : perfectBot.plan(round, rng);
          }
          if (e.t === 'end') end = e.win;
        }
        const s = round.current[0];
        if (plan && s && round.canSwing && s.age >= plan.meet - driveTime(plan.power)) {
          round.swing(plan.x, plan.y, plan.power);
          plan = null;
        }
      }
      expect(crate).toBe(true);
      expect(end).toBe(true);
      expect(round.fireworks).toBe(hit);
      expect(round.thrown).toBeLessThanOrEqual(DYNAMITE.h1!.throws);
      // letGo has run: the rest of the house is on its way down.
      expect(round.world.condemned.size).toBeGreaterThan(0);
      for (let i = 0; i < 6 / DT; i++) round.step();
      expect(round.roof.down).toBe(round.roof.total);
    }
  });

  it('every house has a job its roof can give, and a par inside its budget', () => {
    for (const h of HOUSES) {
      const d = dynamiteDef(h);
      expect(d.roof).toBeGreaterThan(0);
      expect(d.roof).toBeLessThanOrEqual(roofTotal(h));
      expect(d.par).toBeLessThan(d.throws);
      expect(d.par).toBeGreaterThan(1);
    }
  });

  it('stars: one for the job, two at par, three under it', () => {
    const par = DYNAMITE.h3!.par;
    expect(dynamiteStars(HOUSES[2]!, par + 2)).toBe(1);
    expect(dynamiteStars(HOUSES[2]!, par)).toBe(2);
    expect(dynamiteStars(HOUSES[2]!, par - 1)).toBe(3);
  });

  it('breaking sticks beside the walls beats breaking them at the top of the arc', () => {
    let walls = 0;
    let apex = 0;
    for (const h of [HOUSES[3]!, HOUSES[6]!])
      for (const seed of [1, 2, 3]) {
        const setup = { ...dynamiteSetup(h, seed * 31), throws: 16 };
        walls += playRound(setup, perfectBot).used;
        apex += playRound(setup, apexBot).used;
      }
    expect(walls).toBeLessThan(apex * 0.75);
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
