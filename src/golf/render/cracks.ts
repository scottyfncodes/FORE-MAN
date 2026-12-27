import * as THREE from 'three';
import type { Fault } from '../sim/house';
import { Rng } from '../sim/math';
import { PartState, type Part } from '../sim/parts';
import type { World } from '../sim/world';

/**
 * The cracks a golf hole is played on, drawn on the brick: a dark, broken line with a few short
 * branches, wide enough to read from the tee on a phone. Each short length belongs to the brick it
 * is drawn on and goes when that brick does. Reads the simulation, never writes to it.
 */

/** How wide a crack opens at its middle (m), and how long each length of it is. */
const WIDE = 0.105;
const STEP = 0.17;

interface Length {
  part: number;
  /** First vertex of its quad. */
  v: number;
}

export class Cracks {
  readonly mesh: THREE.Mesh;
  private lengths: Length[] = [];
  private readonly parts: readonly Part[];
  private readonly pos: THREE.BufferAttribute;

  constructor(world: World) {
    this.parts = world.parts;
    const verts: number[] = [];
    const idx: number[] = [];
    world.info.faults.forEach((f, i) => this.trace(f, world.parts.filter((p) => p.fault === i), new Rng(101 + i * 17), verts, idx));
    const geo = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(verts), 3);
    geo.setAttribute('position', this.pos);
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0x1b110b, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    this.mesh.frustumCulled = false;
  }

  private trace(f: Fault, bricks: readonly Part[], rng: Rng, verts: number[], idx: number[]): void {
    const flat = f.wall === 'front' || f.wall === 'back';
    const side = f.wall === 'front' || f.wall === 'right' ? 1 : -1;
    // A length of the line from one point on the wall to another, on whichever brick is under it.
    const quad = (a0: number, y0: number, w0: number, a1: number, y1: number, w1: number): void => {
      const am = (a0 + a1) / 2;
      const ym = (y0 + y1) / 2;
      const p = bricks.find((b) => Math.abs((flat ? b.x : b.z) - am) <= (flat ? b.hx : b.hz) + 0.02 && Math.abs(b.y - ym) <= b.hy + 0.02);
      if (!p) return;
      const face = (flat ? p.z + side * p.hz : p.x + side * p.hx) + side * 0.012;
      const len = Math.hypot(a1 - a0, y1 - y0) || 1;
      const na = -(y1 - y0) / len;
      const ny = (a1 - a0) / len;
      const v = verts.length / 3;
      for (const [a, y, w] of [[a0, y0, w0], [a0, y0, -w0], [a1, y1, w1], [a1, y1, -w1]] as const) {
        const aa = a + na * w * 0.5;
        const yy = y + ny * w * 0.5;
        if (flat) verts.push(aa, yy, face);
        else verts.push(face, yy, aa);
      }
      idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      this.lengths.push({ part: p.id, v });
    };
    /** Walks from a point, wandering, and thins out toward the end. */
    const walk = (points: Array<[number, number]>, wide: number, taper: boolean): Array<[number, number]> => {
      const line: Array<[number, number]> = [];
      for (let i = 1; i < points.length; i++) {
        const [a0, y0] = points[i - 1] as [number, number];
        const [a1, y1] = points[i] as [number, number];
        const n = Math.max(1, Math.round(Math.hypot(a1 - a0, y1 - y0) / STEP));
        for (let k = i === 1 ? 0 : 1; k <= n; k++) {
          const jog = k === 0 || k === n ? 0 : (rng.next() - 0.5) * 0.16;
          line.push([a0 + ((a1 - a0) * k) / n + jog, y0 + ((y1 - y0) * k) / n]);
        }
      }
      const at = (i: number): number => {
        const u = i / Math.max(1, line.length - 1);
        return wide * (taper ? 1 - u * 0.85 : 0.45 + 0.75 * Math.sin(Math.PI * u)) * (0.7 + rng.next() * 0.6);
      };
      let w0 = at(0);
      for (let i = 1; i < line.length; i++) {
        const w1 = at(i);
        const [a0, y0] = line[i - 1] as [number, number];
        const [a1, y1] = line[i] as [number, number];
        quad(a0, y0, w0, a1, y1, w1);
        w0 = w1;
      }
      return line;
    };
    const main = walk(f.path, WIDE, false);
    // A few hairs off it, up and out.
    for (let i = 3; i < main.length - 2; i += 3 + Math.floor(rng.next() * 4)) {
      const [a, y] = main[i] as [number, number];
      const dir = rng.next() < 0.5 ? -1 : 1;
      const l = 0.22 + rng.next() * 0.3;
      walk([[a, y], [a + dir * l * 0.6, y + l * 0.4], [a + dir * l, y + l * 0.9]], WIDE * 0.5, true);
    }
  }

  /** Lengths whose brick has gone (or is on its way) go with it. */
  update(): void {
    let changed = false;
    this.lengths = this.lengths.filter(({ part, v }) => {
      if ((this.parts[part] as Part).state === PartState.Intact) return true;
      for (let i = 1; i < 4; i++) this.pos.setXYZ(v + i, this.pos.getX(v), this.pos.getY(v), this.pos.getZ(v));
      return !(changed = true);
    });
    if (changed) this.pos.needsUpdate = true;
  }
}
