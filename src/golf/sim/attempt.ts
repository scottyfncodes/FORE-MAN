import type { HouseSpec, YardSpec } from './house';
import { Stability } from './stability';
import { SHOT_TUNING, type Swing } from './shot';
import { DT, World, type SimEvent } from './world';

export interface AttemptSetup {
  spec: HouseSpec;
  yard: YardSpec;
  par: number;
  hold: number;
  seed: number;
}

export type AttemptEvent = { t: 'groan'; storey: number } | { t: 'buckle'; storey: number } | { t: 'rest'; took: number; strain: number } | { t: 'down'; shots: number };

/** From the groan to the storey going (s). */
const GROAN = 0.55;
/** Enough of the house on the ground (by weight) and the rest gives up too. */
export const ENOUGH = 0.72;
/** A storey dropping hits the one under it this much strain. */
const DROP = 0.45;

export class Attempt {
  readonly world: World;
  readonly legs: Stability;
  shots = 0;
  down = false;
  going: Array<{ storey: number; at: number }> = [];
  gone = new Set<number>();
  events: AttemptEvent[] = [];
  sim: SimEvent[] = [];
  private rev = -1;
  private clock = 0;
  private from = 0;
  busy = false;
  /** The knock a storey has taken from the one above landing on it. */
  private knock: number[];

  constructor(readonly setup: AttemptSetup) {
    this.world = new World(setup.spec, setup.yard, setup.seed);
    this.world.bite = SHOT_TUNING.bite;
    this.legs = new Stability(this.world, setup.hold);
    this.world.press = this.legs.press;
    this.knock = this.legs.storeys.map(() => 0);
    this.rev = this.world.structureRevision();
  }

  strainOf(k: number): number {
    return this.legs.storeys[k]!.strain + this.knock[k]!;
  }

  /** How close the house is to going: the storey everything stands on. */
  get strain(): number {
    return this.down ? 1 : Math.min(1, this.strainOf(0));
  }

  fire(s: Swing): boolean {
    if (this.down || this.busy) return false;
    this.shots++;
    this.busy = true;
    this.from = this.world.demolition();
    this.world.fire(s);
    return true;
  }

  step(dt = DT): void {
    const w = this.world;
    w.step(dt);
    if (w.events.length) {
      const ev = w.drainEvents();
      if (ev.some((e) => e.t === 'spent')) this.rev = -1;
      this.sim.push(...ev);
    }
    this.clock -= dt;
    if (this.clock <= 0) {
      this.clock = 0.05;
      const rev = w.structureRevision();
      if (rev !== this.rev) {
        this.rev = rev;
        this.legs.update();
        if (!this.down && w.demolition() >= ENOUGH) this.groan(0);
        this.legs.storeys.forEach((_, k) => this.strainOf(k) >= 1 && this.groan(k));
      }
    }
    for (const g of this.going) {
      if (w.time < g.at || this.gone.has(g.storey)) continue;
      this.gone.add(g.storey);
      const s = this.legs.storeys[g.storey]!;
      w.buckle(g.storey, s.x, s.z);
      this.events.push({ t: 'buckle', storey: g.storey });
      if (g.storey === 0) {
        this.down = true;
        this.events.push({ t: 'down', shots: this.shots });
      } else {
        this.knock[g.storey - 1]! += DROP;
        this.rev = -1;
      }
    }
    if (this.busy && w.settled && !this.going.some((g) => !this.gone.has(g.storey))) {
      this.busy = false;
      this.events.push({ t: 'rest', took: w.demolition() - this.from, strain: this.strain });
    }
  }

  private groan(k: number): void {
    if (this.going.some((g) => g.storey === k)) return;
    this.going.push({ storey: k, at: this.world.time + GROAN });
    this.events.push({ t: 'groan', storey: k });
  }
}
