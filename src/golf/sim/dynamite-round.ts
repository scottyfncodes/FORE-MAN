import { DYNAMITE_TUNING, GAP, type AimPoint, comboMult, depthOf, difficulty, makeThrow, pickKind, planSwing, rangeFor, stickAt, tempoFor, trickFor, zoneOf, type Grade, type Range, type SwingInput, type SwingPlan, type Throw, type ThrowKind, type ThrowMix } from './dynamite';
import { FOUNDATION_TOP, STOREY_H, type HouseSpec, type YardSpec } from './house';
import { Rng } from './math';
import { PartState, type Part } from './parts';
import { DT, World, type Ball, type SimEvent, type Stick, type WeakKind, type WeakSpot } from './world';

/**
 * One round of Dynamite Golf on one house: the tosses, the one swing each of them gets, the combo,
 * the budget and the finale. Deterministic for a seed and a sequence of swings, so the bots in
 * scripts/golf/dynamite.tune.test.ts and the tests play exactly the game the player does.
 *
 * The job is a share of the house demolished (by weight), so every blast that reaches the house
 * moves the bar. The round never waits for the house to settle: a toss resolves when its stick is
 * gone (gone off, or lying on the lawn), and a second later the next one is called.
 */

export interface RoundSetup {
  spec: HouseSpec;
  yard: YardSpec;
  /** Share of the house (by weight, 0..1) that has to come down. */
  target: number;
  throws: number;
  par: number;
  /** How far down the street, 0..1. */
  level: number;
  seed: number;
  /** How many weak points the house shows (1 to 3). */
  weak: number;
  /** The very first round: the first toss is one very slow lob. */
  firstEver?: boolean;
  /** Seconds before the first tell. */
  lead?: number;
  /** Throws the ramp inside the round is spread over, when the budget is a whole round's bag. */
  pace?: number;
  /** GOOD-or-better hits in a row, carried in from the last house. */
  combo?: number;
  /** How often this house throws each kind (the ramp's own mix without one). */
  mix?: ThrowMix;
}

export interface Prediction {
  pts: number[];
  end: { x: number; y: number; z: number };
  depth: number;
  inside: boolean;
  grade: Grade;
}

export type RoundEvent =
  | { t: 'telegraph'; kind: ThrowKind; side: -1 | 0 | 1; crate: boolean; n: number; launcher: boolean }
  | { t: 'fake' }
  | { t: 'throw'; sticks: number[]; kind: ThrowKind; side: -1 | 0 | 1; crate: boolean; dud: boolean }
  | { t: 'swing'; plan: SwingPlan }
  | { t: 'hit'; grade: Grade; combo: number; mult: number; x: number; y: number; z: number; crate: boolean; err: number; yaw: number }
  | { t: 'miss'; timing: 'early' | 'late' | 'perfect'; by: number; fake: boolean }
  | { t: 'unhit'; crate: boolean }
  | { t: 'free' }
  | { t: 'fizzle'; x: number; y: number; z: number }
  | { t: 'deep'; depth: number; inside: boolean; bonus: number; x: number; y: number; z: number }
  | { t: 'weak'; kind: WeakKind; x: number; y: number; z: number }
  | { t: 'chain'; n: number }
  | { t: 'job' }
  | { t: 'end'; win: boolean };

export type RoundPhase = 'lead' | 'telegraph' | 'fake' | 'flight' | 'gap' | 'settle' | 'won' | 'lost';

export interface RoundStats {
  throws: number;
  hits: number;
  perfect: number;
  inside: number;
  weak: number;
  bestCombo: number;
  chain: number;
}

/** Out of throws: this long for what is already falling to finish the job before it is a fail. */
const LAST_CHANCE = 3.5;
/** A line that passes this close (m, across it) to a weak point is aimed at it: the shot goes in at its height. */
const AIM_LOCK = 1.3;
/** The ball's shortest flight to the stick (s), for a swing dated back. */
const MIN_DRIVE = 0.04;

export class DynamiteRound {
  readonly world: World;
  readonly range: Range;
  readonly setup: RoundSetup;
  private rng: Rng;
  phase: RoundPhase = 'lead';
  private timer: number;
  /** Throws called so far (the one in the air included, duds let go not counted). */
  thrown = 0;
  /** GOOD-or-better hits in a row. */
  combo = 0;
  jobDone = false;
  /** The crate is the throw in play. */
  crate = false;
  /** The current throw's swing has been spent. */
  swung = false;
  private hitThis = false;
  /** The stick of the throw in play. */
  current: Stick[] = [];
  private next: Throw | null = null;
  private fakeNext = false;
  private faked = false;
  private crossers = 0;
  /** The swing in play and the arc its hit will fly. */
  plan: SwingPlan | null = null;
  prediction: Prediction | null = null;
  stats: RoundStats = { throws: 0, hits: 0, perfect: 0, inside: 0, weak: 0, bestCombo: 0, chain: 0 };
  events: RoundEvent[] = [];
  sim: SimEvent[] = [];
  /** The play screen sets this while the collapse camera is away: the next call waits, the world does not. */
  hold = false;
  private chainN = 0;
  private jobClock = 0;
  private crateHit = false;
  private crateGrade: Grade | null = null;
  /** The last stretches of house a tap was sent at. */
  private tapped: number[] = [];
  private swingAge = 0;
  private swingTh: Throw | null = null;
  private ball: Ball | null = null;

  constructor(setup: RoundSetup) {
    this.setup = setup;
    this.world = new World(setup.spec, setup.yard, setup.seed);
    this.rng = new Rng(setup.seed ^ 0x5d1ce);
    let front = -Infinity;
    for (const p of this.world.parts) if (p.house && p.y + p.hy > 0.75) front = Math.max(front, p.z + p.hz);
    this.range = rangeFor(this.world.info, front);
    const r = this.range;
    this.world.dyn = { wallZ: r.wallZ, depth: r.depth, halfW: r.halfW, ridgeY: r.ridgeY, wallTop: r.wallTop };
    this.world.weak = weakSpots(this.world, r, setup.weak, setup.seed);
    this.timer = setup.lead ?? 0;
    this.combo = setup.combo ?? 0;
  }

  /** How much of the job is done, 0..1. */
  get progress(): number {
    return Math.min(1, this.world.demolition() / Math.max(1e-6, this.setup.target));
  }

  get left(): number {
    return this.setup.throws - this.thrown;
  }

  get over(): boolean {
    return this.phase === 'won' || this.phase === 'lost';
  }

  /** The multiplier the next GOOD-or-better hit would carry. */
  get nextMult(): number {
    return comboMult(this.combo + 1);
  }

  /** A swing can be made right now: a toss is in the air with its swing unspent, or a fake is showing. */
  get canSwing(): boolean {
    if (this.swung) return false;
    if (this.phase === 'fake') return true;
    return this.phase === 'flight' && this.current.some((s) => s.alive && !s.driven && !s.grounded);
  }

  /** The throw about to leave (during the tell) or in the air. */
  get throwInPlay(): Throw | null {
    return this.current[0]?.th ?? this.next;
  }

  /**
   * One swing per throw. Returns the plan (what the timing made of it), or null and does nothing if
   * there is nothing to swing at. A swing at a fake is spent on thin air. `ago` dates the swing back
   * (s): a tap is only known to be a tap when the thumb lifts, but it swung when it touched.
   */
  swing(input: SwingInput = {}, ago = 0): SwingPlan | null {
    if (!this.canSwing) return null;
    this.swung = true;
    const D = DYNAMITE_TUNING.swing.drive;
    if (this.phase === 'fake') {
      const th = this.next as Throw;
      const z = zoneOf(th);
      const plan: SwingPlan = { hit: false, err: -th.tStar, timing: 'early', grade: null, meet: 0, ball: { x: z.x, y: z.y, z: z.z }, shot: null };
      this.world.drive(z.x, z.y, z.z, D);
      this.plan = plan;
      this.events.push({ t: 'swing', plan }, { t: 'miss', timing: 'early', by: th.tStar, fake: true });
      this.combo = 0;
      return plan;
    }
    const s = this.current.find((k) => k.alive && !k.driven && !k.grounded) as Stick;
    // A tap is read on the lift but timed from the touch: the ball makes up the difference.
    const back = Math.max(0, Math.min(ago, D - MIN_DRIVE, s.age));
    this.swingAge = s.age - back;
    this.swingTh = s.th;
    // A tap has no line of its own: a clean one goes where the caddie would send it.
    if (input.yaw === undefined) input = { ...input, line: this.tapLine(stickAt(s.th, s.th.tStar)) };
    const plan = planSwing(s.th, this.swingAge, input, this.range, (x, z, yaw) => this.aimPoint(x, z, yaw));
    this.world.comboMult = plan.grade === 'perfect' || plan.grade === 'good' ? comboMult(this.combo + 1) : 1;
    this.ball = this.world.drive(plan.ball.x, plan.ball.y, plan.ball.z, D - back, plan.shot ?? undefined);
    this.plan = plan;
    this.events.push({ t: 'swing', plan });
    return plan;
  }

  /**
   * The rest of the flick: until the ball meets the stick, the swing's line and power can still be
   * refined as the thumb carries on. Timing, and so the grade, stay what they were. Returns the new
   * plan, or null once it is too late.
   */
  steer(input: SwingInput): SwingPlan | null {
    const b = this.ball;
    if (!this.plan?.hit || !this.swingTh || this.hitThis || !b?.alive || !b.shot) return null;
    const plan = planSwing(this.swingTh, this.swingAge, input, this.range, (x, z, yaw) => this.aimPoint(x, z, yaw));
    if (!plan.shot) return null;
    b.shot = plan.shot;
    this.plan = plan;
    return plan;
  }

  step(dt = DT): void {
    this.pump(dt);
    if (this.over) return;
    this.jobClock -= dt;
    if (!this.jobDone && this.jobClock <= 0) {
      this.jobClock = 0.1;
      if (this.world.demolition() >= this.setup.target) {
        this.jobDone = true;
        this.events.push({ t: 'job' });
      }
    }
    if (this.phase === 'lead') {
      this.timer -= dt;
      if (this.timer <= 0) this.call();
    } else if (this.phase === 'telegraph') {
      this.timer -= dt;
      if (this.timer <= 0) {
        if (this.fakeNext && !this.faked) {
          this.faked = true;
          this.phase = 'fake';
          this.timer = DYNAMITE_TUNING.launcher.fakePause;
          this.events.push({ t: 'fake' });
        } else this.release();
      }
    } else if (this.phase === 'fake') {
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
        if (this.world.demolition() >= this.setup.target) {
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

  /**
   * Where a shot met at (ax, az) on a world yaw goes in: at a weak point the line is on (its height
   * and depth), else at the weighted height of the standing walls, partitions and floors within a
   * couple of metres of the line, front to back. Low in a whole house; it climbs as the bottom is blown out, so the next hit goes
   * in where there is something left to hit.
   */
  aimPoint(ax: number, az: number, yaw: number): AimPoint {
    const r = this.range;
    const dx = Math.sin((yaw * Math.PI) / 180);
    const dz = -Math.cos((yaw * Math.PI) / 180);
    // Lined up on a weak point: that is what it is aimed at. The one nearest the line wins, so a
    // line at a deep tank that grazes a crack in the front wall still goes for the tank.
    let best = Infinity;
    let hit: WeakSpot | null = null;
    for (const w of this.world.weak) {
      if (!w.alive || this.world.parts[w.part]?.state !== PartState.Intact) continue;
      const ox = w.x - ax;
      const oz = w.z - az;
      const off = Math.abs(ox * dz - oz * dx);
      if (ox * dx + oz * dz > 0 && off < AIM_LOCK && off < best) {
        best = off;
        hit = w;
      }
    }
    if (hit) return { y: hit.y, depth: Math.max(0.1, r.wallZ - hit.z) };
    const x = ax + (dx / -dz) * Math.max(0, az - r.wallZ);
    let w = 0;
    let wy = 0;
    for (const p of this.world.parts) {
      if (!p.house || p.state !== PartState.Intact || p.kind === 'foundation' || p.kind === 'tile' || p.kind === 'glass' || Math.abs(p.x - x) > 2.4 || p.z > r.wallZ + 0.1) continue;
      const m = Math.min(p.weight, 30);
      w += m;
      wy += m * p.y;
    }
    return { y: w > 0 ? wy / w - 0.6 : FOUNDATION_TOP + 0.45 };
  }

  /**
   * The line of a clean tap from a contact point: at the shallowest weak point still standing, else at
   * the stretch of the house with the most left in it, spreading taps in a row about. A flick beats it
   * by choosing: the deep targets first, at full power.
   */
  private tapLine(at: { x: number; z: number }): number {
    const r = this.range;
    const toward = (x: number, z: number): number => (Math.atan2(x - at.x, at.z - z) * 180) / Math.PI;
    const spots = this.world.weak.filter((w) => w.alive && this.world.parts[w.part]?.state === PartState.Intact);
    const spot = spots.sort((a, b) => a.depth - b.depth)[0];
    if (spot) return toward(spot.x, spot.z);
    const x = this.fullest(this.tapped);
    this.tapped = [x, ...this.tapped].slice(0, 2);
    return toward(x, r.wallZ - r.depth * 0.5);
  }

  /** The stretch of the house (its x) with the most still standing in it; the `recent` ones count for less. */
  fullest(recent: readonly number[] = []): number {
    const r = this.range;
    let best = 0;
    let most = -1;
    for (let x = -r.halfW + 1.2; x <= r.halfW - 1.2; x += 0.6) {
      let m = 0;
      for (const p of this.world.parts) if (p.house && p.state === PartState.Intact && p.kind !== 'foundation' && p.kind !== 'tile' && Math.abs(p.x - x) < 1.8 && p.z < r.wallZ) m += Math.min(p.weight, 30);
      for (const q of recent) if (Math.abs(q - x) < 1.8) m *= 0.55;
      if (m > most) {
        most = m;
        best = x;
      }
    }
    return best;
  }

  /** Steps the world and reads what happened in it. */
  private pump(dt: number): void {
    const w = this.world;
    w.step(dt);
    if (!w.events.length) return;
    const ev = w.drainEvents();
    const mine = (id: number): boolean => this.current.some((s) => s.id === id);
    for (const e of ev) {
      this.sim.push(e);
      if (e.t === 'stickHit') {
        if (this.hitThis) continue;
        this.hitThis = true;
        if (e.crate) {
          this.crateHit = true;
          this.crateGrade = this.plan?.grade ?? null;
        }
        else {
          this.stats.hits++;
          if (e.grade === 'perfect') this.stats.perfect++;
          this.combo = e.grade === 'sliced' ? 0 : this.combo + 1;
          this.stats.bestCombo = Math.max(this.stats.bestCombo, this.combo);
        }
        const s = w.sticks.find((k) => k.id === e.stick);
        if (s && !this.over) this.prediction = { ...w.predictDriven(s), grade: e.grade };
        this.events.push({ t: 'hit', grade: e.grade, combo: this.combo, mult: e.crate ? 1 : w.comboMult, x: e.x, y: e.y, z: e.z, crate: e.crate, err: this.plan?.err ?? 0, yaw: this.plan?.shot?.yaw ?? 0 });
      } else if (e.t === 'pass') {
        if (this.plan && !this.hitThis && !(this.phase === 'fake' || this.plan.meet === 0)) {
          this.events.push({ t: 'miss', timing: this.plan.timing, by: Math.abs(this.plan.err), fake: false });
          if (!this.crate) this.combo = 0;
        }
      } else if (e.t === 'dud' && mine(e.stick)) {
        // A dud let go is the right call: the throw is given back.
        if (e.inert && !this.swung) {
          this.thrown--;
          this.stats.throws = this.thrown;
          this.events.push({ t: 'free' });
        }
      } else if (e.t === 'fizzle') {
        this.combo = 0;
        this.events.push({ t: 'fizzle', x: e.x, y: e.y, z: e.z });
      } else if (e.t === 'weak') {
        this.stats.weak++;
        this.events.push({ t: 'weak', kind: e.kind, x: e.x, y: e.y, z: e.z });
      } else if (e.t === 'blast') {
        if (e.stick !== undefined) {
          this.chainN++;
          if (e.grade !== 'lit' && e.grade !== 'crate' && (e.inside || (e.depth ?? 0) > 0.04)) {
            if (e.inside) this.stats.inside++;
            const depth = e.depth ?? 0;
            this.events.push({ t: 'deep', depth, inside: !!e.inside, bonus: DYNAMITE_TUNING.depth.bonus * depth, x: e.x, y: e.y, z: e.z });
          }
        } else if (this.chainN > 0) this.chainN++;
      }
    }
    if (this.chainN > 0 && w.fuses.size === 0 && !w.sticks.some((s) => s.alive && (s.fuse >= 0 || s.driven))) {
      if (this.chainN > 1) {
        this.stats.chain = Math.max(this.stats.chain, this.chainN);
        this.events.push({ t: 'chain', n: this.chainN });
      }
      this.chainN = 0;
    }
  }

  /** Nothing of this throw is in the air any more, and the swing (if any) has had its say. */
  private resolved(): boolean {
    if (this.current.some((s) => s.alive)) return false;
    for (const b of this.world.balls) if (b.alive && b.planeZ !== undefined && !b.struck && !b.passed) return false;
    return true;
  }

  private afterThrow(): void {
    const s = this.current[0];
    const letGoDud = !!s && s.dud && !this.swung;
    if (!this.hitThis && !letGoDud) {
      this.events.push({ t: 'unhit', crate: this.crate });
      if (!this.crate) this.combo = 0;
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

  /** The launcher (or a trap) gives its tell for the next throw. */
  private call(): void {
    const s = this.setup;
    const L = DYNAMITE_TUNING.launcher;
    this.crate = this.jobDone;
    this.swung = false;
    this.hitThis = false;
    this.current = [];
    this.plan = null;
    this.prediction = null;
    this.ball = null;
    this.swingTh = null;
    this.faked = false;
    this.fakeNext = false;
    let kind: ThrowKind = 'crate';
    let side: -1 | 0 | 1 = 0;
    if (this.crate) this.next = makeThrow(this.rng, 'crate', 0, this.range, 1);
    else {
      const pace = s.pace ?? s.throws;
      const prog = pace > 1 ? Math.min(1, this.thrown / (pace - 1)) : 0;
      const d = difficulty(s.level, prog);
      const first = !!s.firstEver && this.thrown === 0;
      kind = first ? 'lob' : pickKind(this.rng, d, s.mix);
      side = kind === 'crosser' ? (this.crossers++ % 2 === 0 ? -1 : 1) : kind === 'angled' ? (this.rng.next() < 0.5 ? -1 : 1) : 0;
      const th = makeThrow(this.rng, kind, side, this.range, first ? DYNAMITE_TUNING.toss.tempo.first : tempoFor(s.level, prog));
      // Tricks never in the first two throws of a round.
      const trick = this.thrown < 2 ? { fake: false, dud: false } : trickFor(this.rng, d);
      th.dud = trick.dud;
      this.fakeNext = trick.fake;
      this.next = th;
      this.thrown++;
      this.stats.throws = this.thrown;
    }
    this.phase = 'telegraph';
    this.timer = this.crate ? L.crateTell : L.tell;
    this.events.push({ t: 'telegraph', kind, side, crate: this.crate, n: this.thrown, launcher: kind !== 'crosser' });
  }

  private release(): void {
    const th = this.next as Throw;
    this.current = [this.world.toss(th, this.crate)];
    this.phase = 'flight';
    this.events.push({ t: 'throw', sticks: this.current.map((x) => x.id), kind: th.kind, side: th.side, crate: this.crate, dud: th.dud });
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

  /** The crate was hit PERFECT: in a round of the street, a stroke off. */
  get cleanCrate(): boolean {
    return this.crateHit && this.crateGrade === 'perfect';
  }
}

/**
 * The weak points a house shows, deterministic for a seed: a cracked lintel in the front wall, a gas
 * tank deep inside, and from the middle of the street a support beam deep inside too. The deep ones
 * only pay off for a clean, hard, well-aimed hit.
 */
export function weakSpots(w: World, r: Range, n: number, seed: number): WeakSpot[] {
  const rng = new Rng(seed ^ 0x3ea7);
  const P = w.parts;
  const intact = (p: Part): boolean => p.state === PartState.Intact;
  const out: WeakSpot[] = [];
  const add = (kind: WeakKind, p: Part | undefined): void => {
    if (!p || out.some((o) => o.part === p.id)) return;
    out.push({ kind, part: p.id, x: p.x, y: p.y, z: p.z, depth: depthOf(p.z, r), alive: true });
  };
  // The crack: a lintel over a ground-floor window or the door in the front wall.
  const lintels = P.filter((p) => p.house && intact(p) && p.kind === 'lintel' && p.wall === 'front' && p.y < FOUNDATION_TOP + STOREY_H).sort((a, b) => a.x - b.x);
  add('crack', lintels.length ? lintels[Math.floor(rng.next() * lintels.length)] : undefined);
  // The deep tank: the gas bottle furthest into the house.
  const tanks = P.filter((p) => p.volatile && intact(p) && p.z < r.wallZ - r.depth * 0.3).sort((a, b) => a.z - b.z);
  if (n >= 2) add('tank', tanks[0]);
  // The beam: a partition high in the ground storey, deep in, on the other side from the tank.
  if (n >= 3) {
    const tank = out.find((o) => o.kind === 'tank');
    const bx = tank ? -Math.sign(tank.x || 1) * Math.min(2, r.halfW - 1.5) : 0;
    const by = FOUNDATION_TOP + STOREY_H - 0.7;
    const bz = r.wallZ - r.depth * 0.45;
    let best: Part | undefined;
    let bd = Infinity;
    for (const p of P) {
      if (!p.house || !intact(p) || p.kind !== 'partition') continue;
      const d = Math.hypot(p.x - bx, (p.y - by) * 1.5, p.z - bz);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    add('beam', best);
  }
  return out;
}
