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
