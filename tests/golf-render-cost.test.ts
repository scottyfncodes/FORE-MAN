import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MOODS } from '../src/foreman/render/mood';
import { cactusGeometry } from '../src/foreman/render/nature';
import { SHADOW, shadowReach } from '../src/foreman/render/shadow';
import { chamferBox } from '../src/golf/render/chamfer';

describe('the brick', () => {
  const g = chamferBox(0.6, 0.3, 0.2, 0.03);
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const idx = g.index as THREE.BufferAttribute;
  const v = (i: number, a = p): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(a as THREE.BufferAttribute, i);

  it('fills its box exactly, in 44 triangles', () => {
    g.computeBoundingBox();
    const size = (g.boundingBox as THREE.Box3).getSize(new THREE.Vector3());
    expect(size.x).toBeCloseTo(0.6);
    expect(size.y).toBeCloseTo(0.3);
    expect(size.z).toBeCloseTo(0.2);
    expect(idx.count / 3).toBe(44);
  });

  it('is closed, faces outward everywhere, and is lit from the side it faces', () => {
    const edges = new Map<string, number>();
    const key = (i: number): string => v(i).toArray().map((x) => x.toFixed(4)).join();
    for (let t = 0; t < idx.count; t += 3) {
      const [a, b, c] = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
      const face = v(b).sub(v(a)).cross(v(c).sub(v(a)));
      expect(face.length()).toBeGreaterThan(0);
      expect(face.dot(v(a))).toBeGreaterThan(0);
      for (const i of [a, b, c]) expect(v(i, n).dot(face)).toBeGreaterThan(0);
      for (const [i, j] of [[a, b], [b, c], [c, a]] as const) edges.set(`${key(i)}|${key(j)}`, (edges.get(`${key(i)}|${key(j)}`) ?? 0) + 1);
    }
    for (const [e, count] of edges) {
      expect(count).toBe(1);
      expect(edges.get(e.split('|').reverse().join('|'))).toBe(1);
    }
  });
});

describe('what casts a shadow', () => {
  it('agrees with the light: anything the shadow camera can see does, far scrub does not', () => {
    for (const m of Object.values(MOODS)) {
      const reach = shadowReach(m.sunAt);
      const cam = new THREE.OrthographicCamera(-SHADOW.half, SHADOW.half, SHADOW.half, -SHADOW.half, 2, 80);
      cam.position.set(...m.sunAt);
      cam.lookAt(...SHADOW.at);
      cam.updateMatrixWorld();
      cam.updateProjectionMatrix();
      const f = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      let seen = 0;
      for (let x = -60; x <= 60; x += 3)
        for (let z = -80; z <= 40; z += 3) {
          if (!f.intersectsSphere(new THREE.Sphere(new THREE.Vector3(x, 0.5, z), 1))) continue;
          seen++;
          expect(reach(x, 0.5, z, 1)).toBe(true);
        }
      expect(seen).toBeGreaterThan(50);
      expect(reach(0, 0, -150, 2)).toBe(false);
    }
  });
});

it('a cactus a long way off is the same size in a third of the triangles', () => {
  const near = cactusGeometry(7);
  const far = cactusGeometry(7, true);
  const tris = (g: THREE.BufferGeometry): number => (g.index as THREE.BufferAttribute).count / 3;
  expect(tris(far)).toBeLessThan(tris(near) / 3);
  for (const g of [near, far]) g.computeBoundingBox();
  const [a, b] = [near, far].map((g) => (g.boundingBox as THREE.Box3).getSize(new THREE.Vector3())) as [THREE.Vector3, THREE.Vector3];
  expect(a.distanceTo(b)).toBeLessThan(0.15);
});
