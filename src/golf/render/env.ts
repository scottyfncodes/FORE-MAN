import * as THREE from 'three';
import { foliageMaterial, leafMass } from '../../foreman/render/nature';
import { seeded } from '../../foreman/render/noise';
import type { HouseInfo } from '../sim/house';

/**
 * The garden round the house: the flower beds along the front wall and the trees, drawn from the
 * layout; their trunks and branches are also solid parts in the simulation. The range it stands
 * on, the path included, is foreman/render/range.ts.
 */

export interface Env {
  group: THREE.Group;
  update(dt: number, t: number): void;
  shakeTree(x: number, z: number, amount: number): void;
}

const FLOWERS = [0xf06292, 0xffd54f, 0xfff6e4, 0xff8a50, 0xba68c8];

export function buildEnv(info: HouseInfo): Env {
  const group = new THREE.Group();
  const time = { value: 0 };
  const rnd = seeded(61);

  // Flower beds: turned soil in a row of set stones, greenery, and blooms standing out of it.
  const soil = new THREE.MeshStandardMaterial({ color: 0x5f4230, roughness: 1 });
  const beds: Array<[number, number]> = [
    [-info.W / 2 + 0.2, info.doorX - 1.9],
    [info.doorX + 1.9, info.W / 2 - 0.2],
  ];
  const d = new THREE.Object3D();
  const col = new THREE.Color();
  const stones = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.1, 0), new THREE.MeshStandardMaterial({ roughness: 0.95 }), 120);
  const leafGeo = leafMass([{ x: 0, y: 0.12, z: 0, rx: 0.15, ry: 0.13, rz: 0.13 }], 26, 0.075, 0x33491f, 0x86a548, 3);
  const leaves = new THREE.InstancedMesh(leafGeo, foliageMaterial(time, 0.05), 120);
  const petal = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.062, 1), new THREE.MeshStandardMaterial({ roughness: 0.75 }), 240);
  let ns = 0;
  let nl = 0;
  let np = 0;
  for (const [x0, x1] of beds) {
    const bed = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 0.14, 0.72), soil);
    bed.position.set((x0 + x1) / 2, 0.05, 0.4);
    bed.receiveShadow = true;
    group.add(bed);
    for (let x = x0; x <= x1 && ns < 120; x += 0.19) {
      d.position.set(x, 0.06, 0.8 + (rnd() - 0.5) * 0.05);
      d.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
      d.scale.set(0.9 + rnd() * 0.4, 0.75 + rnd() * 0.4, 0.9 + rnd() * 0.3);
      d.updateMatrix();
      stones.setMatrixAt(ns, d.matrix);
      stones.setColorAt(ns++, col.set(0xc7b094).multiplyScalar(0.75 + rnd() * 0.4));
    }
    d.rotation.set(0, 0, 0);
    for (let x = x0 + 0.15; x < x1 - 0.1 && nl < 120; x += 0.23) {
      const s = 0.9 + rnd() * 0.75;
      const z = 0.36 + rnd() * 0.2;
      d.position.set(x, 0.1, z);
      d.rotation.y = rnd() * 6;
      d.scale.setScalar(s);
      d.updateMatrix();
      leaves.setMatrixAt(nl++, d.matrix);
      const bloom = FLOWERS[Math.floor(rnd() * FLOWERS.length)] as number;
      for (let k = 0; k < 2 && np < 240; k++) {
        d.position.set(x + (rnd() - 0.5) * 0.18, 0.1 + s * (0.22 + rnd() * 0.08), z + (rnd() - 0.3) * 0.18);
        d.scale.set(1, 0.7, 1).multiplyScalar(0.8 + rnd() * 0.5);
        d.updateMatrix();
        petal.setMatrixAt(np, d.matrix);
        petal.setColorAt(np++, col.set(bloom));
      }
    }
  }
  stones.count = ns;
  leaves.count = nl;
  petal.count = np;
  for (const m of [stones, leaves, petal]) {
    m.receiveShadow = true;
    m.computeBoundingSphere();
  }
  stones.castShadow = leaves.castShadow = true;
  group.add(stones, leaves, petal);

  // Mesquites: a leaning trunk that forks, and a loose crown that lets the sky through.
  const canopies: Array<{ mesh: THREE.Object3D; x: number; z: number; shake: number; base: THREE.Vector3 }> = [];
  const bark = new THREE.MeshStandardMaterial({ color: 0x5d4636, roughness: 1 });
  const crown = foliageMaterial(time, 0.012);
  const limb = (s: number, x: number, z: number, pts: Array<[number, number, number]>, r: number): void => {
    const path = new THREE.CatmullRomCurve3(pts.map(([a, b, c]) => new THREE.Vector3(a * s, b * s, c * s)));
    const m = new THREE.Mesh(new THREE.TubeGeometry(path, 8, r * s, 7, false), bark);
    // Thinner toward the tip.
    const p = m.geometry.getAttribute('position');
    for (let i = 0; i <= 8; i++) {
      const c = path.getPointAt(i / 8);
      const k = 1.25 - (i / 8) * 0.8;
      for (let j = 0; j <= 7; j++) {
        const o = i * 8 + j;
        p.setXYZ(o, c.x + (p.getX(o) - c.x) * k, c.y + (p.getY(o) - c.y) * k, c.z + (p.getZ(o) - c.z) * k);
      }
    }
    m.position.set(x, 0, z);
    m.castShadow = m.receiveShadow = true;
    group.add(m);
  };
  for (const t of info.trees) {
    const s = t.s;
    limb(s, t.x, t.z, [[0, -0.1, 0], [0.05, 1.2, 0.03], [-0.04, 2.4, 0], [0.05, 3.9, 0]], 0.2);
    limb(s, t.x, t.z, [[0, 2.2, 0], [0.5, 2.8, 0.1], [1.2, 3.4, 0.1], [1.7, 4.2, 0.2]], 0.1);
    limb(s, t.x, t.z, [[0, 2.7, 0], [-0.5, 3.2, 0.1], [-1.1, 3.7, 0.2], [-1.5, 4.5, 0.3]], 0.095);
    limb(s, t.x, t.z, [[0, 2.5, 0], [0.1, 3.1, -0.5], [0.3, 3.8, -1.0]], 0.08);
    const geo = leafMass(
      [
        { x: 0, y: 0.35, z: 0, rx: 1.5, ry: 0.95, rz: 1.35 },
        { x: 1.25, y: -0.1, z: 0.3, rx: 1.05, ry: 0.7, rz: 0.95 },
        { x: -1.25, y: 0.05, z: -0.1, rx: 1.05, ry: 0.72, rz: 0.95 },
        { x: 0.2, y: 0.95, z: -0.3, rx: 1.05, ry: 0.65, rz: 0.95 },
        { x: -0.3, y: -0.2, z: 0.95, rx: 1.0, ry: 0.62, rz: 0.75 },
        { x: 0.4, y: -0.1, z: -1.0, rx: 0.95, ry: 0.65, rz: 0.75 },
      ].map((c) => ({ x: c.x * s, y: c.y * s, z: c.z * s, rx: c.rx * s, ry: c.ry * s, rz: c.rz * s })),
      900, 0.24 * s, 0x34421c, 0x9fb057, Math.round(Math.abs(t.x * 13 + t.z * 7)) + 5, 0.5,
    );
    const mesh = new THREE.Mesh(geo, crown);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.position.set(t.x, 4.6 * s, t.z);
    group.add(mesh);
    canopies.push({ mesh, x: t.x, z: t.z, shake: 0, base: mesh.position.clone() });
  }

  return {
    group,
    update(dt: number, t: number): void {
      time.value = t;
      for (const cp of canopies) {
        cp.shake = Math.max(0, cp.shake - dt * 1.6);
        const k = cp.shake;
        cp.mesh.position.set(cp.base.x + Math.sin(t * 23) * 0.08 * k, cp.base.y + Math.sin(t * 17) * 0.03 * k, cp.base.z + Math.cos(t * 19) * 0.06 * k);
        cp.mesh.rotation.z = Math.sin(t * 0.7 + cp.x) * 0.015 + Math.sin(t * 21) * 0.04 * k;
      }
    },
    shakeTree(x: number, z: number, amount: number): void {
      for (const cp of canopies) {
        const dd = Math.hypot(cp.x - x, cp.z - z);
        if (dd < 6) cp.shake = Math.min(1, cp.shake + amount * (1 - dd / 6));
      }
    },
  };
}
