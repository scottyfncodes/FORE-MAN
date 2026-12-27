import * as THREE from 'three';

/**
 * A box with its edges taken off, in 44 triangles and 24 vertices. A house is up to two thousand
 * bricks, each drawn again for its shadow, so this is most of what the renderer draws. The faces
 * keep flat normals and the bevels blend from one face's to the next, so an edge catches the light
 * as a rounded one does.
 */
export function chamferBox(w: number, h: number, d: number, bevel: number): THREE.BufferGeometry {
  const half = [w / 2, h / 2, d / 2] as const;
  const b = Math.min(bevel, ...half);
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  // One vertex per corner per face: axis is the face's, x/y/z the corner's signs (0 or 1).
  const at = (axis: number, x: number, y: number, z: number): number => axis * 8 + x + y * 2 + z * 4;
  for (let axis = 0; axis < 3; axis++)
    for (let c = 0; c < 8; c++) {
      const s = [c & 1, (c >> 1) & 1, c >> 2].map((v) => v * 2 - 1);
      for (let k = 0; k < 3; k++) {
        pos.push((s[k] as number) * ((half[k] as number) - (k === axis ? 0 : b)));
        nor.push(k === axis ? (s[k] as number) : 0);
      }
    }
  const v = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const p = (i: number, to: THREE.Vector3): THREE.Vector3 => to.fromArray(pos, i * 3);
  /** A triangle, wound to face away from the middle of the box. */
  const tri = (i: number, j: number, k: number): void => {
    p(i, v);
    const out = p(j, e1).sub(v).cross(p(k, e2).sub(v)).dot(v);
    idx.push(...(out > 0 ? [i, j, k] : [i, k, j]));
  };
  const corner = (axis: number, signs: readonly [number, number, number]): number => at(axis, ...signs);
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3;
    const t = (axis + 2) % 3;
    const signs = (a: number, m: number, n: number): [number, number, number] => {
      const s: [number, number, number] = [0, 0, 0];
      s[axis] = a;
      s[u] = m;
      s[t] = n;
      return s;
    };
    for (const a of [0, 1]) {
      // The face, then the bevel along each edge that runs the way of this axis.
      const [q0, q1, q2, q3] = [corner(axis, signs(a, 0, 0)), corner(axis, signs(a, 1, 0)), corner(axis, signs(a, 1, 1)), corner(axis, signs(a, 0, 1))];
      tri(q0, q1, q2);
      tri(q0, q2, q3);
      for (const n of [0, 1]) {
        const [r0, r1, r2, r3] = [corner(u, signs(0, a, n)), corner(u, signs(1, a, n)), corner(t, signs(1, a, n)), corner(t, signs(0, a, n))];
        tri(r0, r1, r2);
        tri(r0, r2, r3);
      }
    }
  }
  for (let c = 0; c < 8; c++) tri(c, 8 + c, 16 + c);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/**
 * A brick laid in a wall, in 52 triangles and 32 vertices. At the wall's two faces it is a
 * `chamferBox`, with the gap round it that makes the mortar line. Halfway through the wall it swells
 * by `swell` a side, square corners and all, into its neighbours: that is what keeps daylight from
 * coming through the joints, and through the hole the bevels leave where three bricks meet.
 * `through` is the axis (0 x, 1 y, 2 z) you would look along to see the other side of the wall.
 */
export function wallBox(w: number, h: number, d: number, bevel: number, through: number, swell: number): THREE.BufferGeometry {
  const half = [w / 2, h / 2, d / 2] as const;
  const b = Math.min(bevel, ...half);
  const u = (through + 1) % 3;
  const t = (through + 2) % 3;
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  /** A vertex of the face that looks along `on`, at a corner given by signs: `n` is through the wall, 0 halfway. */
  const vertex = (on: number, n: number, [a, c]: readonly [number, number]): number => {
    const s = [0, 0, 0];
    s[through] = n;
    s[u] = a;
    s[t] = c;
    for (let k = 0; k < 3; k++) {
      pos.push((s[k] as number) * ((half[k] as number) + (n === 0 ? swell : k === on ? 0 : -b)));
      nor.push(k === on ? (s[k] as number) : 0);
    }
    return pos.length / 3 - 1;
  };
  /** A flat run of corners, anticlockwise seen from outside at the near end; `flip` for the far end. */
  const fan = (flip: boolean, ...q: number[]): void => {
    for (let k = 1; k + 1 < q.length; k++) idx.push(q[0] as number, ...(flip ? [q[k + 1] as number, q[k] as number] : [q[k] as number, q[k + 1] as number]));
  };
  // Round the brick, anticlockwise as seen from the near end.
  const ring = [[1, -1], [1, 1], [-1, 1], [-1, -1]] as const;
  // Per side, its two corners at the near end, halfway and at the far end.
  const sides = ring.map((p, i) => {
    const q = ring[(i + 1) % 4] as (typeof ring)[number];
    const on = p[0] === q[0] ? u : t;
    return [1, 0, -1].map((n) => [vertex(on, n, p), vertex(on, n, q)]) as [[number, number], [number, number], [number, number]];
  });
  for (const [end, flip] of [[0, false], [2, true]] as const) {
    const face = ring.map((p) => vertex(through, flip ? -1 : 1, p)) as [number, number, number, number];
    fan(flip, ...face);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const side = sides[i] as (typeof sides)[number];
      const next = sides[j] as (typeof sides)[number];
      const [p, q] = side[end];
      const [mp, mq] = side[1];
      // The bevel along the face, the half of the side behind it, then the corner, running out to nothing halfway.
      fan(flip, face[i] as number, p, q, face[j] as number);
      fan(flip, p, mp, mq, q);
      fan(flip, face[j] as number, q, next[end][0]);
      fan(flip, q, mq, next[end][0]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}
