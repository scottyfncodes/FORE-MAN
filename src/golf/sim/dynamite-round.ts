import { DOUBLE_FROM, GAP, TELEGRAPH, makeDouble, makeThrow, pickKind, rangeFor, stickAt, streakReach, tempoFor, type Grade, type Range, type Throw } from './dynamite';
import type { HouseSpec, YardSpec } from './house';
import { Rng } from './math';
import { DT, World, type SimEvent, type Stick } from './world';

/**
 * One round of Dynamite Golf on one house: the throws, the one swing each of them gets, the
 * streak, the budget and the finale. Deterministic for a seed and a sequence of swings, so the bots
 * in scripts/golf/dynamite.tune.test.ts and the tests play exactly the game the player does.
 *
 * The round never waits for the house to settle. A throw resolves when its sticks are gone (hit or
 * dud); a second later the next one is called, while the last one's rubble is still falling.
 */

export interface RoundSetup {
  spec: HouseSpec;
  yard: YardSpec;
  /** Roof sections that have to come down. */
  need: number;
  throws: number;
  par: number;
  /** How far down the street, 0..1. */
  level: number;
  seed: number;
  /** The very first round: the first throw is one very slow lob. */
  firstEver?: boolean;
  /** A tall screen: the lobs use the sky (see rangeFor). */
  tall?: boolean;
  /** A short, wide screen (a phone on its side): the lobs stay nearer the roof. */
  short?: boolean;
  /** Seconds before the first telegraph (the load map flashes). */
  lead?: number;
}

export type RoundEvent =
  | { t: 'telegraph'; side: -1 | 0 | 1; double: boolean; crate: boolean; n: number }
  | { t: 'throw'; sticks: number[]; side: -1 | 0 | 1; double: boolean; crate: boolean }
  | { t: 'swing'; x: number; y: number; power: number }
  | { t: 'hit'; grade: Grade; streak: number; x: number; y: number; z: number; power: number; crate: boolean; double: boolean }
  | { t: 'miss'; timing: 'early' | 'late'; by: number; x: number; y: number; z: number }
  | { t: 'unhit'; crate: boolean }
  | { t: 'chain'; n: number }
  | { t: 'job' }
  | { t: 'end'; win: boolean };

export type RoundPhase = 'lead' | 'telegraph' | 'flight' | 'gap' | 'settle' | 'won' | 'lost';

export interface RoundStats {
  throws: number;
  hits: number;
  dead: number;
  bestStreak: number;
  chain: number;
}

/** The crate gets a longer call: it is the last swing, and everybody should be looking. */
const CRATE_CALL = 1.1;
/** Out of throws: this long for what is already falling to finish the job before it is a fail. */
const LAST_CHANCE = 3.5;

export class DynamiteRound {
  readonly world: World;
  readonly range: Range;
  readonly setup: RoundSetup;
  private rng: Rng;
  phase: RoundPhase = 'lead';
  private timer: number;
  /** Throws called so far (the one in the air included). */
  thrown = 0;
  streak = 0;
  jobDone = false;
  /** The crate is the throw in play. */
  crate = false;
  /** The current throw is a double. */
  double = false;
  private lastDouble = false;
  /** The current throw's swing has been spent. */
  swung = false;
  private hitThis = false;
  /** Sticks of the throw in play. */
  current: Stick[] = [];
  private nextThrows: Throw[] = [];
  /** Which side the throw being called comes from (0: both). */
  side: -1 | 0 | 1 = -1;
  stats: RoundStats = { throws: 0, hits: 0, dead: 0, bestStreak: 0, chain: 0 };
  events: RoundEvent[] = [];
  sim: SimEvent[] = [];
  /** The play screen sets this while the collapse camera is away: the next call waits, the world does not. */
  hold = false;
  private chainN = 0;
  private jobClock = 0;
  private crateHit = false;
  private singles = 0;

  constructor(setup: RoundSetup) {
    this.setup = setup;
    this.world = new World(setup.spec, setup.yard, setup.seed);
    this.rng = new Rng(setup.seed ^ 0x5d1ce);
    let front = -Infinity;
    for (const p of this.world.parts) if (p.house && p.y + p.hy > 0.75) front = Math.max(front, p.z + p.hz);
    this.range = rangeFor(this.world.info, front, setup.tall, setup.short);
    this.timer = setup.lead ?? 0;
  }

  get roof(): { down: number; total: number } {
    return this.world.roofSections();
  }

  get left(): number {
    return this.setup.throws - this.thrown;
  }

  get over(): boolean {
    return this.phase === 'won' || this.phase === 'lost';
  }

  /** A swing can be made right now: a throw is in the air and its swing is unspent. */
  get canSwing(): boolean {
    return this.phase === 'flight' && !this.swung && this.current.some((s) => s.alive && !s.loose);
  }

  /** One swing per throw. Returns false (and does nothing) if there is nothing to swing at. */
  swing(x: number, y: number, power: number): boolean {
    if (!this.canSwing) return false;
    this.swung = true;
    this.world.stickBoost = streakReach(this.streak);
    this.world.drive(x, y, power, this.range.planeZ);
    this.events.push({ t: 'swing', x, y, power });
    return true;
  }

  step(dt = DT): void {
    if (this.over) {
      this.pump(dt);
      return;
    }
    this.pump(dt);
    this.jobClock -= dt;
    if (!this.jobDone && this.jobClock <= 0) {
      this.jobClock = 0.1;
      if (this.roof.down >= this.setup.need) {
        this.jobDone = true;
        this.events.push({ t: 'job' });
      }
    }
    if (this.phase === 'lead') {
      this.timer -= dt;
      if (this.timer <= 0) this.call();
    } else if (this.phase === 'telegraph') {
      this.timer -= dt;
      if (this.timer <= 0) this.release();
    } else if (this.phase === 'flight') {
      if (this.resolved()) this.afterThrow();
    } else if (this.phase === 'gap') {
      if (!this.hold) this.timer -= dt;
      if (this.timer <= 0) {
        if (this.jobDone || this.left > 0) this.call();
        else {
          this.phase = 'settle';
          this.timer = LAST_CHANCE;
        }
      }
    } else if (this.phase === 'settle') {
      this.timer -= dt;
      if (this.jobDone) this.call();
      else if (this.timer <= 0 || this.world.settled) {
        // One last look: the count is only checked ten times a second.
        if (this.roof.down >= this.setup.need) {
          this.jobDone = true;
          this.events.push({ t: 'job' });
          this.call();
        } else {
          this.phase = 'lost';
          this.events.push({ t: 'end', win: false });
        }
      }
    }
  }

  /** Steps the world and reads what happened in it. */
  private pump(dt: number): void {
    const w = this.world;
    w.step(dt);
    if (!w.events.length) return;
    const ev = w.drainEvents();
    for (const e of ev) {
      this.sim.push(e);
      if (e.t === 'stickHit') {
        // One swing through both sticks of a double is one hit, not two.
        if (this.hitThis) continue;
        this.hitThis = true;
        if (e.crate) this.crateHit = true;
        else {
          this.streak++;
          this.stats.hits++;
          if (e.grade === 'dead') this.stats.dead++;
          this.stats.bestStreak = Math.max(this.stats.bestStreak, this.streak);
        }
        this.events.push({ t: 'hit', grade: e.grade, streak: this.streak, x: e.x, y: e.y, z: e.z, power: e.power, crate: e.crate, double: this.double });
      } else if (e.t === 'pass') {
        this.miss(e.x, e.y, e.z);
      } else if (e.t === 'blast' && e.stick !== undefined) {
        this.chainN++;
      } else if (e.t === 'blast' && this.chainN > 0) {
        this.chainN++;
      }
    }
    if (this.chainN > 0 && w.fuses.size === 0 && !w.sticks.some((s) => s.alive && s.fuse >= 0)) {
      if (this.chainN > 1) {
        this.stats.chain = Math.max(this.stats.chain, this.chainN);
        this.events.push({ t: 'chain', n: this.chainN });
      }
      this.chainN = 0;
    }
  }

  /** The ball went through the plane and touched nothing. Was the swing early or late? */
  private miss(x: number, y: number, z: number): void {
    let best = Infinity;
    let when = 0;
    const p = { x: 0, y: 0, vx: 0, vy: 0, skipped: false, down: false };
    for (const s of this.current) {
      if (s.loose) continue;
      for (let tau = -1.2; tau <= 1.2; tau += DT) {
        const t = s.age + tau;
        if (t < 0 || t > s.th.end) continue;
        stickAt(s.th, t, p);
        const d = Math.hypot(p.x - x, p.y - y);
        if (d < best) {
          best = d;
          when = tau;
        }
      }
    }
    // The stick gets to the spot later than the ball did: the swing was early.
    this.events.push({ t: 'miss', timing: when > 0 ? 'early' : 'late', by: Math.abs(when), x, y, z });
    if (!this.crate) this.streak = 0;
  }

  /** Nothing of this throw is left in the air, and the swing (if any) has had its say. */
  private resolved(): boolean {
    if (this.current.some((s) => s.alive)) return false;
    for (const b of this.world.balls) if (b.alive && b.planeZ !== undefined && !b.struck && !b.passed) return false;
    return true;
  }

  private afterThrow(): void {
    if (!this.hitThis) {
      this.events.push({ t: 'unhit', crate: this.crate });
      if (!this.crate) this.streak = 0;
    }
    if (this.crate) {
      // Hit or not, the job is done and the house comes down. A hit just does it with fireworks.
      this.world.letGo();
      this.phase = 'won';
      this.events.push({ t: 'end', win: true });
      return;
    }
    this.phase = 'gap';
    this.timer = GAP;
  }

  /** The caddie calls the next throw: which side, and whether it is a double or the crate. */
  private call(): void {
    const s = this.setup;
    this.crate = this.jobDone;
    this.swung = false;
    this.hitThis = false;
    this.current = [];
    // Strictly left, right, left, right. A double comes from both and does not break the count.
    const left: -1 | 1 = this.singles % 2 === 0 ? -1 : 1;
    if (this.crate) {
      this.double = false;
      this.side = left;
      this.nextThrows = [makeThrow(this.rng, 'crate', left, this.range, 1)];
    } else {
      const prog = s.throws > 1 ? this.thrown / (s.throws - 1) : 0;
      const tempo = tempoFor(s.level, prog);
      this.double = this.streak >= DOUBLE_FROM && !this.lastDouble;
      this.lastDouble = this.double;
      if (this.double) {
        this.side = 0;
        this.nextThrows = makeDouble(this.rng, this.range, tempo);
      } else {
        this.side = left;
        this.singles++;
        const first = s.firstEver && this.thrown === 0;
        this.nextThrows = [makeThrow(this.rng, first ? 'lob' : pickKind(this.rng, s.level, prog), left, this.range, first ? 0.6 : tempo)];
      }
      this.thrown++;
      this.stats.throws = this.thrown;
    }
    this.phase = 'telegraph';
    this.timer = this.crate ? CRATE_CALL : TELEGRAPH;
    this.events.push({ t: 'telegraph', side: this.side, double: this.double, crate: this.crate, n: this.thrown });
  }

  private release(): void {
    this.current = this.nextThrows.map((th) => this.world.toss(th, this.range.planeZ, this.crate));
    this.phase = 'flight';
    this.events.push({ t: 'throw', sticks: this.current.map((x) => x.id), side: this.side, double: this.double, crate: this.crate });
  }

  /** The throws about to leave the arms (during the telegraph), for the traps to wind up to. */
  get called(): readonly Throw[] {
    return this.nextThrows;
  }

  drain(): { round: RoundEvent[]; sim: SimEvent[] } {
    const out = { round: this.events, sim: this.sim };
    this.events = [];
    this.sim = [];
    return out;
  }

  /** Did the crate go up (the finale with fireworks)? */
  get fireworks(): boolean {
    return this.crateHit;
  }
}
