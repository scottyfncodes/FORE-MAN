import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Joins the still pieces under `root` that share a material into one mesh each, so a prop made of
 * twenty boxes costs a couple of draws. Anything under `moving` is left alone, as are instanced
 * meshes and meshes with several materials.
 */
export function weld(root: THREE.Object3D, moving: THREE.Object3D[] = []): void {
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  const sets = new Map<string, THREE.Mesh[]>();
  const visit = (o: THREE.Object3D): void => {
    if (moving.includes(o)) return;
    const m = o as THREE.Mesh;
    if (m.isMesh && !(o as THREE.InstancedMesh).isInstancedMesh && !Array.isArray(m.material) && m.visible && !m.children.length && !m.name) {
      const key = `${m.material.uuid}|${m.castShadow}|${m.receiveShadow}|${m.renderOrder}|${Object.keys(m.geometry.attributes).sort().join()}`;
      const set = sets.get(key);
      if (set) set.push(m);
      else sets.set(key, [m]);
    }
    for (const c of o.children) visit(c);
  };
  visit(root);
  for (const set of sets.values()) {
    const first = set[0] as THREE.Mesh;
    if (set.length < 2) continue;
    const parts = set.map((m) => {
      const g = m.geometry.clone();
      if (!g.index) g.setIndex(Array.from({ length: g.getAttribute('position').count }, (_, i) => i));
      const to = inverse.clone().multiply(m.matrixWorld);
      g.applyMatrix4(to);
      // A mirrored piece would come out inside out.
      if (to.determinant() < 0) {
        const idx = g.index as THREE.BufferAttribute;
        for (let i = 0; i < idx.count; i += 3) {
          const a = idx.getX(i);
          idx.setX(i, idx.getX(i + 1));
          idx.setX(i + 1, a);
        }
      }
      return g;
    });
    const joined = new THREE.Mesh(mergeGeometries(parts, false), first.material);
    joined.castShadow = first.castShadow;
    joined.receiveShadow = first.receiveShadow;
    joined.renderOrder = first.renderOrder;
    for (const p of parts) p.dispose();
    for (const m of set) {
      m.removeFromParent();
      m.geometry.dispose();
    }
    root.add(joined);
  }
}
