import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fbm2, noise2, noiseTexture, seeded } from './noise';

/** The natural half of the range: ground, grass, brush, cactus, rocks and mesas. All procedural, all scenery. */

export interface Lot {
  /** The house: frontage and depth; it stands from z = 0 back to -depth. */
  width: number;
  depth: number;
  teeZ: number;
  /** Half the width of the strip somebody still waters. */
  strip: number;
}

/** Ground height. Dead flat across the lot, where the game is played, and rolling away beyond it. */
export function groundY(x: number, z: number): number {
  const d = Math.max(Math.abs(x) * 0.95, Math.abs(z - 2) * 0.9);
  const k = Math.min(1, Math.max(0, (d - 40) / 70));
  if (k <= 0) return 0;
  return k * k * (3 - 2 * k) * ((fbm2(x * 0.011 + 9, z * 0.011 + 4, 3) - 0.42) * 15 + (noise2(x * 0.05, z * 0.05) - 0.5) * 1.1);
}

const GROUND_HEAD = /* glsl */ `
varying vec2 vGw;
uniform sampler2D uNoise;
uniform vec4 uLot;
uniform vec3 uDirtA; uniform vec3 uDirtB; uniform vec3 uStraw; uniform vec3 uSage;
`;

const GROUND_BODY = /* glsl */ `
{
  vec4 fine = texture2D(uNoise, vGw * 0.31);
  vec4 wide = texture2D(uNoise, vec2(vGw.x * 0.8 - vGw.y * 0.6, vGw.x * 0.6 + vGw.y * 0.8) * 0.083);
  float soft = texture2D(uNoise, vGw * 0.027 + 0.4).b;
  float big = texture2D(uNoise, vGw * 0.0071 + 0.13).b;
  // Hardpan: two dusts, grit, and cracks where it has baked.
  vec3 dirt = mix(uDirtA, uDirtB, smoothstep(0.3, 0.7, soft * 0.6 + big * 0.4));
  dirt *= 0.66 + 0.46 * fine.r + 0.24 * wide.r;
  float baked = smoothstep(0.52, 0.7, big * 0.5 + wide.b * 0.5);
  dirt *= 1.0 - (1.0 - fine.a) * 0.3 * baked;
  // The strip: mown both ways, worn through in patches, ragged at its edges.
  float ax = abs(vGw.x) + (soft - 0.5) * 9.0 + (wide.b - 0.5) * 3.0;
  float inStrip = (1.0 - smoothstep(uLot.w - 3.0, uLot.w + 2.0, ax)) * smoothstep(-130.0, -60.0, vGw.y) * (1.0 - smoothstep(uLot.z + 14.0, uLot.z + 24.0, vGw.y));
  float worn = smoothstep(0.56, 0.74, wide.b * 0.55 + soft * 0.55);
  float cover = mix(smoothstep(0.42, 0.8, soft * 0.5 + big * 0.5) * 0.75, 1.0 - worn * 0.85, inStrip);
  // Bare where feet go: round the tee and along the foot of the walls.
  vec2 q = max(abs(vGw - vec2(0.0, -uLot.y * 0.5)) - vec2(uLot.x, uLot.y) * 0.5, 0.0);
  float wall = length(q);
  cover *= smoothstep(0.15, 1.3, wall + (wide.b - 0.5));
  cover *= 0.45 + 0.55 * smoothstep(1.2, 3.4, length((vGw - vec2(0.0, uLot.z)) * vec2(0.7, 1.0)) + (wide.b - 0.5) * 2.0);
  float g = smoothstep(0.25, 0.75, cover * 1.5 - (1.0 - fine.g) * 0.55);
  vec3 grass = mix(uStraw, uSage, smoothstep(0.28, 0.68, wide.b * 0.6 + soft * 0.4) * (0.35 + 0.65 * inStrip));
  grass *= 0.62 + 0.62 * fine.g + 0.14 * wide.g;
  float band = smoothstep(-0.25, 0.25, sin(vGw.y * 0.9 + (soft - 0.5) * 1.2));
  grass *= 1.0 + (band - 0.5) * 0.13 * inStrip;
  vec3 col = mix(dirt, grass, g);
  // The house sits in the ground, not on it.
  col *= 1.0 - 0.5 * exp(-wall * 1.5);
  diffuseColor.rgb *= col;
}
`;

export function buildGround(lot: Lot): THREE.Mesh {
  // Fine rows near the lot, coarse ones out by the mesas.
  const N = 84;
  const R = 640;
  const at = (i: number): number => {
    const u = (i / N) * 2 - 1;
    return Math.sign(u) * Math.pow(Math.abs(u), 2.1) * R;
  };
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) pos.push(at(i), groundY(at(i), at(j)), at(j));
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const a = j * (N + 1) + i;
      idx.push(a, a + N + 1, a + 1, a + 1, a + N + 1, a + N + 2);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, {
      uNoise: { value: noiseTexture() },
      uLot: { value: new THREE.Vector4(lot.width, lot.depth, lot.teeZ, lot.strip) },
      uDirtA: { value: new THREE.Color(0xe2bb84) },
      uDirtB: { value: new THREE.Color(0xcb8f5c) },
      uStraw: { value: new THREE.Color(0xd9bd6c) },
      uSage: { value: new THREE.Color(0x8f9c48) },
    });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGw;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGw = (modelMatrix * vec4(position, 1.0)).xz;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${GROUND_HEAD}`).replace('#include <color_fragment>', `#include <color_fragment>\n${GROUND_BODY}`);
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  // After what stands on it, for the same reason as the sky.
  mesh.renderOrder = 4;
  return mesh;
}

// ------------------------------------------------------------------ leaves

/** Leaves, blades and brush: lit by the way the whole clump faces, both sides alike, and leaning on the wind. */
export function foliageMaterial(time: { value: number }, sway: number): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  mat.onBeforeCompile = (s) => {
    s.uniforms.uTime = time;
    s.uniforms.uSway = { value: sway };
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uSway;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      {
        #ifdef USE_INSTANCING
          vec2 wAt = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
        #else
          vec2 wAt = modelMatrix[3].xz;
        #endif
        float ph = wAt.x * 0.35 + wAt.y * 0.21;
        float gust = sin(uTime * 1.3 + ph) * 0.6 + sin(uTime * 3.1 + ph * 2.7 + position.x * 2.0) * 0.4;
        transformed.xz += vec2(gust, gust * 0.35) * uSway * max(0.0, position.y);
      }`,
    );
    // The clump's own normal on both faces: a leaf seen from behind is not a dark leaf.
    s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize(vNormal);\nvec3 nonPerturbedNormal = normal;');
  };
  mat.customProgramCacheKey = () => 'range-foliage-1';
  return mat;
}

export interface Clump {
  x: number;
  y: number;
  z: number;
  rx: number;
  ry: number;
  rz: number;
}

/** A mass of leaves over a few overlapping ellipsoids: dark inside and underneath, light where the sky gets at it. */
export function leafMass(clumps: Clump[], leaves: number, size: number, dark: number, light: number, seed: number, narrow = 0.55): THREE.BufferGeometry {
  const rnd = seeded(seed);
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const cd = new THREE.Color(dark);
  const cl = new THREE.Color(light);
  const c = new THREE.Color();
  const n = new THREE.Vector3();
  const u = new THREE.Vector3();
  const v = new THREE.Vector3();
  const p = new THREE.Vector3();
  const lo = Math.min(...clumps.map((k) => k.y - k.ry));
  const hi = Math.max(...clumps.map((k) => k.y + k.ry));
  for (let i = 0; i < leaves; i++) {
    const k = clumps[i % clumps.length] as Clump;
    const a = rnd() * Math.PI * 2;
    const h = rnd() * 1.75 - 0.75;
    const r = Math.sqrt(Math.max(0, 1 - h * h));
    n.set(Math.cos(a) * r, h, Math.sin(a) * r);
    const shell = 0.6 + 0.4 * Math.sqrt(rnd());
    p.set(k.x + n.x * k.rx * shell, k.y + n.y * k.ry * shell, k.z + n.z * k.rz * shell);
    u.set(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize();
    v.crossVectors(u, n).normalize();
    // Mostly facing out, tipped about a bit.
    u.crossVectors(n, v).addScaledVector(n, (rnd() - 0.5) * 1.1).normalize();
    const s = size * (0.6 + rnd() * 0.8);
    const o = pos.length / 3;
    for (const [su, sv] of [[-1, 0], [0, -narrow], [1, 0], [0, narrow]] as const) pos.push(p.x + u.x * s * su + v.x * s * sv, p.y + u.y * s * su + v.y * s * sv, p.z + u.z * s * su + v.z * s * sv);
    const nx = n.x * 0.8;
    const ny = n.y * 0.8 + 0.35;
    const nz = n.z * 0.8;
    const l = Math.hypot(nx, ny, nz) || 1;
    const t = Math.min(1, Math.max(0, ((p.y - lo) / (hi - lo)) * 0.55 + (shell - 0.6) * 0.75 + (rnd() - 0.4) * 0.35));
    c.copy(cd).lerp(cl, t);
    for (let q = 0; q < 4; q++) {
      nor.push(nx / l, ny / l, nz / l);
      col.push(c.r, c.g, c.b);
    }
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** A tuft: a handful of bent blades, dark at the root. One metre tall: scale it. */
function tuftGeometry(blades: number, seed: number, spread: number): THREE.BufferGeometry {
  const rnd = seeded(seed);
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < blades; i++) {
    const a = (i / blades) * Math.PI * 2 + rnd();
    const lean = 0.12 + rnd() * spread;
    const h = 0.6 + rnd() * 0.4;
    const w = 0.055 + rnd() * 0.035;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const bx = dx * 0.08;
    const bz = dz * 0.08;
    const o = pos.length / 3;
    const pts: Array<[number, number, number]> = [[0, 0, 1], [lean * 0.4, h * 0.55, 0.8], [lean * 1.1, h, 0]];
    for (const [out, y, k] of pts)
      for (const s of k ? [-1, 1] : [0]) {
        pos.push(bx + dx * out - dz * s * w * k, y, bz + dz * out + dx * s * w * k);
        nor.push(dx * 0.25, 0.95, dz * 0.25);
        const t = 0.42 + 0.68 * (y / h);
        col.push(t, t, t * 0.96);
      }
    idx.push(o, o + 1, o + 2, o + 2, o + 1, o + 3, o + 2, o + 3, o + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** Dry grass over the lot: short and thin where the game is, tall at the edges and in the near corners of the picture. */
export function buildGrass(lot: Lot, time: { value: number }, count: number, keepOff: (x: number, z: number) => boolean): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(tuftGeometry(7, 5, 0.5), foliageMaterial(time, 0.07), count);
  const rnd = seeded(311);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const c = new THREE.Color();
  const straw = new THREE.Color(0xe6cd84);
  const sage = new THREE.Color(0xa0aa5c);
  let n = 0;
  for (let guard = 0; n < count && guard < count * 12; guard++) {
    const near = guard % 5 !== 0;
    const x = near ? (rnd() - 0.5) * 2 * (lot.strip + 8) : (rnd() - 0.5) * 120;
    const z = near ? lot.teeZ + 8 - rnd() * (lot.teeZ + 24) : lot.teeZ + 6 - rnd() * 110;
    if (keepOff(x, z)) continue;
    // It grows in drifts.
    const drift = noise2(x * 0.32 + 5, z * 0.32 + 8);
    if (drift < 0.42 + rnd() * 0.25) continue;
    const lane = Math.abs(x) < 4.4 && z > 1 && z < lot.teeZ + 3;
    if (lane && rnd() < 0.55) continue;
    const edge = Math.min(1, Math.max(0, (Math.abs(x) - 5) / 9));
    const front = z > lot.teeZ + 2 ? 0.14 : 0;
    const h = lane ? 0.1 + rnd() * 0.1 : 0.16 + rnd() * 0.18 + edge * rnd() * 0.45 + front;
    p.set(x, groundY(x, z) - 0.01, z);
    q.setFromEuler(e.set((rnd() - 0.5) * 0.3, rnd() * 6.3, (rnd() - 0.5) * 0.3));
    s.set(h * (0.9 + rnd() * 0.7), h, h * (0.9 + rnd() * 0.7));
    mesh.setMatrixAt(n, m.compose(p, q, s));
    mesh.setColorAt(n, c.copy(straw).lerp(sage, rnd() * 0.8 * (1 - edge * 0.5)).multiplyScalar(0.82 + rnd() * 0.3));
    n++;
  }
  mesh.count = n;
  mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}

/** Mesquite and creosote: loose grey-green mounds on bare stems. */
export function brushGeometry(seed: number): THREE.BufferGeometry {
  return leafMass(
    [
      { x: 0, y: 0.55, z: 0, rx: 0.85, ry: 0.5, rz: 0.8 },
      { x: 0.55, y: 0.42, z: 0.25, rx: 0.55, ry: 0.4, rz: 0.55 },
      { x: -0.5, y: 0.45, z: -0.2, rx: 0.6, ry: 0.42, rz: 0.55 },
    ],
    120, 0.17, 0x474a2c, 0xa9ab70, seed,
  );
}

function tint(g: THREE.BufferGeometry, f: (x: number, y: number, z: number) => THREE.Color): THREE.BufferGeometry {
  const p = g.getAttribute('position');
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const c = f(p.getX(i), p.getY(i), p.getZ(i));
    col.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** Prickly pear: flat pads growing out of each other, with fruit along the top edges. */
export function cactusGeometry(seed: number, far = false): THREE.BufferGeometry {
  const rnd = seeded(seed);
  const parts: THREE.BufferGeometry[] = [];
  const m = new THREE.Matrix4();
  const lo = new THREE.Color(0x4c6a3c);
  const hi = new THREE.Color(0x9bb36a);
  const c = new THREE.Color();
  const fruit = new THREE.Color(0xb83a4a);
  const pad = (x: number, y: number, z: number, r: number, ry: number, rz: number, depth: number): void => {
    const g = far ? new THREE.SphereGeometry(1, 7, 4) : new THREE.SphereGeometry(1, 10, 7);
    g.scale(r * 0.82, r, r * 0.2);
    g.translate(0, r * 0.92, 0);
    m.makeRotationFromEuler(new THREE.Euler(0, ry, rz)).setPosition(x, y, z);
    g.applyMatrix4(m);
    const t = 0.75 - depth * 0.05;
    parts.push(tint(g, (_x, py) => c.copy(lo).lerp(hi, Math.min(1, (py - y) / (r * 2)) * t + 0.1)));
    const tip = new THREE.Vector3(0, r * 1.8, 0).applyMatrix4(m);
    if (depth < 2)
      for (let i = 0; i < 2; i++) pad(tip.x + (i ? 1 : -1) * r * 0.4, tip.y - r * 0.3, tip.z, r * (0.68 + rnd() * 0.2), ry + (rnd() - 0.5) * 1.6, rz + (i ? -1 : 1) * (0.35 + rnd() * 0.45), depth + 1);
    else {
      const f = far ? new THREE.SphereGeometry(r * 0.17, 4, 2) : new THREE.SphereGeometry(r * 0.17, 6, 5);
      f.translate(tip.x, tip.y, tip.z);
      parts.push(tint(f, () => fruit));
    }
  };
  for (let i = 0; i < 3; i++) pad((rnd() - 0.5) * 0.7, -0.05, (rnd() - 0.5) * 0.6, 0.26 + rnd() * 0.08, rnd() * 3, (rnd() - 0.5) * 0.7, 0);
  return mergeGeometries(parts) as THREE.BufferGeometry;
}

/** Yucca: a ball of stiff spikes, some with last year's flower stalk. */
export function yuccaGeometry(seed: number): THREE.BufferGeometry {
  const rnd = seeded(seed);
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const spike = (dx: number, dy: number, dz: number, len: number, w: number, a: THREE.Color, b: THREE.Color): void => {
    const sx = -dz;
    const sz = dx;
    const l = Math.hypot(sx, sz) || 1;
    for (const [k, s] of [[0.05, -1], [0.05, 1], [1, 0]] as const) {
      pos.push(dx * len * k + (sx / l) * w * s, 0.2 + dy * len * k, dz * len * k + (sz / l) * w * s);
      nor.push(dx * 0.5, 0.8, dz * 0.5);
      const c = k > 0.5 ? b : a;
      col.push(c.r, c.g, c.b);
    }
  };
  const a = new THREE.Color(0x4d5c3a);
  const b = new THREE.Color(0xc3c98a);
  for (let i = 0; i < 46; i++) {
    const t = rnd() * Math.PI * 2;
    const up = 0.1 + rnd() * 0.9;
    const r = Math.sqrt(1 - Math.min(0.98, up * up * 0.9));
    spike(Math.cos(t) * r, up, Math.sin(t) * r, 0.55 + rnd() * 0.3, 0.035, a, b);
  }
  const stalk = new THREE.Color(0x9c7f52);
  if (rnd() < 0.7) {
    spike(0.05, 1, 0.03, 1.7, 0.03, stalk, stalk);
    spike(0.02, 1, 0.06, 1.7, 0.03, stalk, stalk);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

export function rockGeometry(seed: number): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const k = 0.72 + noise2(x * 1.7 + seed, y * 1.7 + z * 2.3 + seed) * 0.55;
    p.setXYZ(i, x * k, Math.max(-0.25, y * k * 0.72), z * k * 0.85);
  }
  g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------ mesas

const STRATA = [0xb4583a, 0xcf8455, 0xa94d35, 0xdca474, 0xbd6844, 0xc97a50].map((c) => new THREE.Color(c));
const TALUS = new THREE.Color(0xcb925f);
const CAP = new THREE.Color(0xd2a878);

/** A mesa: a skirt of fallen rock, a banded cliff with gullies cut into it, and a flat top. */
export function mesaGeometry(seed: number, rx: number, rz: number, h: number): THREE.BufferGeometry {
  const N = 64;
  // Height, how far out, and how much the gullies cut, from the foot up.
  const prof: Array<[number, number, number]> = [[-0.12, 1.62, 0.1], [0.1, 1.36, 0.3], [0.3, 1.14, 0.6], [0.4, 1.03, 1], [0.44, 1.05, 1], [0.6, 0.99, 1.1], [0.64, 0.93, 1], [0.8, 0.9, 1.1], [0.84, 0.93, 0.9], [0.97, 0.89, 0.9], [1.0, 0.84, 0.8], [1.01, 0.4, 0.4]];
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  const ring = (j: number, i: number): [number, number, number] => {
    const [y, out, cut] = prof[j] as [number, number, number];
    const a = ((i % N) / N) * Math.PI * 2;
    const cx = Math.cos(a);
    const cz = Math.sin(a);
    const big = fbm2(cx * 1.6 + seed * 3.1 + 20, cz * 1.6 + seed + 20, 3);
    const gully = Math.abs(noise2(cx * 7 + seed, cz * 7 + seed * 2) - 0.5) * 2;
    const r = out * (0.72 + big * 0.56) - cut * 0.11 * (1 - gully);
    return [cx * r * rx, (y + (y > 0.9 ? (noise2(cx * 2 + seed, cz * 2) - 0.5) * 0.05 : 0)) * h, cz * r * rz];
  };
  const shade = (y: number, a: number): THREE.Color => {
    const t = y / h;
    if (t > 0.985) return c.copy(CAP);
    if (t < 0.34) return c.copy(TALUS).lerp(STRATA[0] as THREE.Color, Math.max(0, t) * 0.9);
    const k = Math.floor(t * 13 + noise2(a * 0.7 + seed, t * 3) * 1.4);
    return c.copy(STRATA[k % STRATA.length] as THREE.Color);
  };
  for (let j = 0; j + 1 < prof.length; j++)
    for (let i = 0; i < N; i++) {
      const p = [ring(j, i), ring(j + 1, i), ring(j, i + 1), ring(j, i + 1), ring(j + 1, i), ring(j + 1, i + 1)];
      const mid = p.reduce((s, q) => s + q[1], 0) / 6;
      const k = shade(mid, i);
      for (const q of p) {
        pos.push(...q);
        col.push(k.r, k.g, k.b);
      }
    }
  const top = (prof[prof.length - 1] as [number, number, number])[0] * h;
  for (let i = 0; i < N; i++) {
    pos.push(...ring(prof.length - 1, i), 0, top, 0, ...ring(prof.length - 1, i + 1));
    for (let q = 0; q < 3; q++) col.push(CAP.r, CAP.g, CAP.b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** The last ranges, a paper silhouette all the way round the horizon. */
export function ridgeGeometry(seed: number, r: number, h: number): THREE.BufferGeometry {
  const N = 220;
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * Math.PI * 2;
    const x = Math.cos(a);
    const z = Math.sin(a);
    const n = fbm2(x * 5 + seed, z * 5 + seed, 4);
    // Flat tops here and there, the way the country goes.
    const y = h * (0.25 + Math.min(0.62, n) * 1.1);
    pos.push(x * r, -20, z * r, x * r, y, z * r);
    if (i < N) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}
