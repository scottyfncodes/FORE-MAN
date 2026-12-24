import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { weld } from '../src/foreman/render/weld';

const triangles = (root: THREE.Object3D): number => {
  let n = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) n += (m.geometry.index?.count ?? m.geometry.getAttribute('position').count) / 3;
  });
  return n;
};

describe('welding scenery', () => {
  it('joins still pieces by material without moving them, and leaves the moving ones', () => {
    const wood = new THREE.MeshStandardMaterial();
    const steel = new THREE.MeshStandardMaterial();
    const root = new THREE.Group();
    root.position.set(5, 0, 2);
    root.rotation.y = 0.7;
    const inner = new THREE.Group();
    inner.position.x = 3;
    inner.scale.x = -1;
    const arm = new THREE.Group();
    arm.position.y = 4;
    arm.add(new THREE.Mesh(new THREE.BoxGeometry(), wood));
    inner.add(new THREE.Mesh(new THREE.BoxGeometry(), wood), new THREE.Mesh(new THREE.BoxGeometry(2, 1, 1).toNonIndexed(), steel));
    root.add(new THREE.Mesh(new THREE.BoxGeometry(), wood), inner, arm);
    const still = new THREE.Box3().setFromObject(root);
    const before = triangles(root);
    weld(root, [arm]);
    const after = new THREE.Box3().setFromObject(root);
    expect(triangles(root)).toBe(before);
    expect(arm.children).toHaveLength(1);
    // One joined wood mesh; the lone steel one stays where it was.
    expect(root.children.filter((o) => (o as THREE.Mesh).isMesh)).toHaveLength(1);
    expect(inner.children).toHaveLength(1);
    expect(after.min.distanceTo(still.min)).toBeLessThan(1e-5);
    expect(after.max.distanceTo(still.max)).toBeLessThan(1e-5);
    // Every joined face still looks outward from its own box.
    const g = (root.children.find((o) => (o as THREE.Mesh).isMesh) as THREE.Mesh).geometry;
    const p = g.getAttribute('position');
    const v = [0, 1, 2].map(() => new THREE.Vector3());
    for (let i = 0; i < (g.index?.count ?? 0); i += 3) {
      v.forEach((q, k) => q.fromBufferAttribute(p, g.index!.getX(i + k)));
      const [a, b, c] = v as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
      const n = b.clone().sub(a).cross(c.clone().sub(a));
      const centre = new THREE.Vector3(a.x > 1.5 ? 3 : 0, 0, 0);
      expect(n.dot(a.clone().sub(centre))).toBeGreaterThan(0);
    }
  });
});
