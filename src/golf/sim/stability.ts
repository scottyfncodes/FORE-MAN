import { FOUNDATION_TOP, STOREY_H } from './house';
import { clamp } from './math';
import { PartState, type Part } from './parts';
import type { World } from './world';

/**
 * What a house stands on. Every storey is held up by its legs: the piers between the windows, the
 * corners, the partitions. At each course the weight above is spread over the legs left standing the
 * way a footing carries it: evenly if it sits over their middle, piled on to one edge if it does not.
 *
 * So two things bring a storey down: taking a lot of leg, or taking it all from one side. What has
 * fallen still weighs on the floors it lies on, so the weight above never gets any lighter, and a leg
 * once cracked stays cracked: strain only ever goes up.
 *
 * It reads the world and changes nothing. A storey's strain is 0 on an untouched house and 1 when its
 * worst leg can carry no more; the attempt (sim/attempt.ts) buckles it then.
 */

/** How well a part carries, against its size on plan. Anything not here carries nothing. */
const CARRY: Partial<Record<Part['kind'], number>> = { brick: 1, lintel: 1, partition: 0.4 };
const COURSE = 0.3;
/** The read works in spots this far apart on plan, taking out the wall this far round each (m). */
const SPOT = 0.6;
const ROUND = 0.9;
const UPSTAIRS = 0.45;

export interface Storey {
  /** 0 untouched, 1 it goes. */
  strain: number;
  /** Which way it leans (metres the weight sits off the middle of the legs): x to the right, z toward the tee. */
  leanX: number;
  leanZ: number;
  /** Where on plan the worst leg is. */
  x: number;
  z: number;
}

interface Row {
  y: number;
  storey: number;
  legs: Part[];
  /** The weight above it, and where its middle is. */
  n: number;
  wx: number;
  wz: number;
}

export class Stability {
  readonly storeys: Storey[] = [];
  /** Per part: how close the leg it belongs to is to its limit, 0..1. Decides how a shot bites. */
  readonly press: Float32Array;
  private rows: Row[] = [];
  /** The worst stress in each storey of the untouched house. */
  private readonly rest: number[];

  /** `hold`: how many times its everyday load the worst leg of a storey can take. */
  constructor(world: World, readonly hold: number) {
    const P = world.parts;
    this.press = new Float32Array(P.length);
    const mass = P.filter((p) => p.house && !p.tags.includes('chimney') && !p.tags.includes('porch'));
    const legs = P.filter((p) => p.house && CARRY[p.kind] !== undefined && !p.tags.includes('chimney') && !p.tags.includes('gable'));
    for (let k = 0; k < world.info.storeys; k++) {
      this.storeys.push({ strain: 0, leanX: 0, leanZ: 0, x: 0, z: 0 });
      const base = FOUNDATION_TOP + k * STOREY_H;
      for (let i = 0; i < Math.round(STOREY_H / COURSE) - 1; i++) {
        const y = base + COURSE * (i + 0.5);
        let n = 0;
        let mx = 0;
        let mz = 0;
        for (const p of mass) {
          if (p.y <= y) continue;
          n += p.weight;
          mx += p.weight * p.x;
          mz += p.weight * p.z;
        }
        this.rows.push({ y, storey: k, legs: legs.filter((p) => Math.abs(p.y - y) < p.hy - 0.01), n, wx: mx / n, wz: mz / n });
      }
    }
    this.rest = this.measure(null);
    this.update();
  }

  /** How well a leg carries now: its size on plan, less what it has lost. */
  private carries(p: Part): number {
    if (p.state !== PartState.Intact) return 0;
    const k = p.mat === 'foundation' ? 2 : p.mat === 'oldBrick' ? 0.6 : 1;
    return 4 * p.hx * p.hz * (CARRY[p.kind] as number) * k * (p.hp0 > 0 ? 0.35 + 0.65 * clamp(p.hp / p.hp0, 0, 1) : 1);
  }

  /** The worst stress in each storey. With `limit` (per storey) it also fills in `press` and where the worst leg is. */
  private measure(limit: number[] | null): number[] {
    const worst = this.storeys.map(() => 0);
    if (limit) this.press.fill(0);
    for (const row of this.rows) {
      const stress = this.footing(row);
      if (!stress) {
        worst[row.storey] = Infinity;
        continue;
      }
      const s = this.storeys[row.storey] as Storey;
      for (const p of row.legs) {
        if (p.state !== PartState.Intact) continue;
        const v = stress.at(p);
        if (limit) this.press[p.id] = Math.max(this.press[p.id] as number, Math.min(1, v / (limit[row.storey] as number)));
        if (v > (worst[row.storey] as number)) {
          worst[row.storey] = v;
          if (limit) {
            s.leanX = stress.ex;
            s.leanZ = stress.ez;
            s.x = p.x;
            s.z = p.z;
          }
        }
      }
    }
    return worst;
  }

  /** How the weight over a course lies on the legs left in it (less any that are `out`), or null if nothing is left. */
  private footing(row: Row, out?: (p: Part) => boolean): { at: (p: Part) => number; ex: number; ez: number } | null {
    let a = 0;
    let ax = 0;
    let az = 0;
    for (const p of row.legs) {
      if (out?.(p)) continue;
      const c = this.carries(p);
      a += c;
      ax += c * p.x;
      az += c * p.z;
    }
    if (a <= 1e-6) return null;
    const cx = ax / a;
    const cz = az / a;
    let ix = 0.05;
    let iz = 0.05;
    for (const p of row.legs) {
      if (out?.(p)) continue;
      const c = this.carries(p);
      ix += c * (p.x - cx) * (p.x - cx);
      iz += c * (p.z - cz) * (p.z - cz);
    }
    const ex = row.wx - cx;
    const ez = row.wz - cz;
    return { at: (p) => Math.max(0, row.n / a + (row.n * ex * (p.x - cx)) / ix + (row.n * ez * (p.z - cz)) / iz), ex, ez };
  }

  /**
   * What each leg is worth, 0..1 a storey: how much worse off the rest would be with the wall round
   * it gone. This is the read: the pressed legs say where the weight is, this says where it matters.
   */
  worth(): Float32Array {
    const out = new Float32Array(this.press.length);
    for (let k = 0; k < this.storeys.length; k++) {
      const rows = this.rows.filter((r) => r.storey === k);
      const spots = new Map<string, { x: number; z: number; v: number; ids: Set<number> }>();
      for (const r of rows)
        for (const p of r.legs) {
          if (p.state !== PartState.Intact) continue;
          const x = Math.round(p.x / SPOT) * SPOT;
          const z = Math.round(p.z / SPOT) * SPOT;
          const key = `${x},${z}`;
          const s = spots.get(key) ?? { x, z, v: 0, ids: new Set() };
          s.ids.add(p.id);
          spots.set(key, s);
        }
      for (const s of spots.values())
        for (const r of rows) {
          const gone = (p: Part): boolean => Math.hypot(p.x - s.x, p.z - s.z) < ROUND;
          const f = this.footing(r, gone);
          if (!f) continue;
          for (const p of r.legs) if (p.state === PartState.Intact && !gone(p)) s.v = Math.max(s.v, f.at(p));
        }
      // By rank, so the read always tells legs apart; and quieter upstairs, where a floor is only a push on the one below.
      const order = [...spots.values()].sort((a, b) => a.v - b.v);
      const top = k === 0 ? 1 : UPSTAIRS;
      order.forEach((s, i) => {
        for (const id of s.ids) out[id] = Math.max(out[id] as number, top * Math.max(0.05, i / Math.max(1, order.length - 1)));
      });
    }
    return out;
  }

  /** Reads the house as it stands. */
  update(): void {
    const worst = this.measure(this.rest.map((r) => r * this.hold));
    worst.forEach((w, k) => {
      const s = this.storeys[k] as Storey;
      s.strain = Math.max(s.strain, clamp((w / (this.rest[k] as number) - 1) / (this.hold - 1), 0, 9));
    });
  }
}
