import * as THREE from 'three';

/** A small seeded generator, so the range is laid out the same on every visit. */
export function seeded(seed: number): () => number {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

function hash(x: number, y: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth value noise, 0..1, repeating every `p` cells when a period is given. */
export function noise2(x: number, y: number, p = 0): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const w = (k: number): number => (p ? ((k % p) + p) % p : k);
  const a = hash(w(xi), w(yi));
  const b = hash(w(xi + 1), w(yi));
  const c = hash(w(xi), w(yi + 1));
  const d = hash(w(xi + 1), w(yi + 1));
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbm2(x: number, y: number, octaves: number, p = 0): number {
  let sum = 0;
  let amp = 0.5;
  let tot = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise2(x, y, p);
    tot += amp;
    x *= 2;
    y *= 2;
    p *= 2;
    amp *= 0.5;
  }
  return sum / tot;
}

const SIZE = 256;
let shared: THREE.DataTexture | null = null;

/**
 * One tiling texture that every natural surface reads (the ground, the clouds, the smoke), made once
 * per visit: red is grit and pebbles, green is dry grass lying every way, blue is soft cloud,
 * alpha is the cracks in baked mud.
 */
export function noiseTexture(): THREE.DataTexture {
  if (shared) return shared;
  const n = SIZE;
  const px = new Uint8Array(n * n * 4);
  const rnd = seeded(77);
  const grit = new Float32Array(n * n).fill(0.5);
  const straw = new Float32Array(n * n).fill(0.35);
  const at = (x: number, y: number): number => (((y % n) + n) % n) * n + (((x % n) + n) % n);
  for (let i = 0; i < 1300; i++) {
    // A pebble: lit at the top left, dark at the bottom right.
    const x = rnd() * n;
    const y = rnd() * n;
    const r = 0.7 + rnd() * rnd() * 3.2;
    const k = 0.18 + rnd() * 0.3;
    for (let dy = -Math.ceil(r); dy <= r; dy++)
      for (let dx = -Math.ceil(r); dx <= r; dx++) {
        if (dx * dx + dy * dy > r * r) continue;
        const o = at(Math.floor(x + dx), Math.floor(y + dy));
        grit[o] = 0.5 - ((dx + dy) / (2 * r)) * k * 1.6 + k * 0.25;
      }
  }
  for (let i = 0; i < 2600; i++) {
    // A blade: a short bent stroke.
    let x = rnd() * n;
    let y = rnd() * n;
    let a = rnd() * Math.PI * 2;
    const tone = 0.15 + rnd() * 0.85;
    const len = 5 + rnd() * 11;
    const bend = (rnd() - 0.5) * 0.16;
    for (let s = 0; s < len; s++) {
      straw[at(Math.floor(x), Math.floor(y))] = tone * (0.6 + (0.4 * s) / len);
      x += Math.cos(a);
      y += Math.sin(a);
      a += bend;
    }
  }
  // Cracks: the borders between the cells of a jittered grid.
  const G = 9;
  const cells: Array<[number, number]> = [];
  for (let i = 0; i < G * G; i++) cells.push([rnd(), rnd()]);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const o = y * n + x;
      const wob = noise2((x / n) * 32, (y / n) * 32, 32) * 0.35;
      const gx = (x / n) * G + wob;
      const gy = (y / n) * G + wob;
      let d1 = 9;
      let d2 = 9;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const cx = Math.floor(gx) + i;
          const cy = Math.floor(gy) + j;
          const c = cells[(((cy % G) + G) % G) * G + (((cx % G) + G) % G)] as [number, number];
          const d = Math.hypot(cx + c[0] - gx, cy + c[1] - gy);
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) d2 = d;
        }
      const crack = Math.min(1, (d2 - d1) * 9);
      px[o * 4] = Math.max(0, Math.min(255, ((grit[o] as number) + (rnd() - 0.5) * 0.16) * 255));
      px[o * 4 + 1] = (straw[o] as number) * 255;
      px[o * 4 + 2] = Math.max(0, Math.min(255, (fbm2((x / n) * 4, (y / n) * 4, 5, 4) * 1.5 - 0.25) * 255));
      px[o * 4 + 3] = crack * 255;
    }
  const t = new THREE.DataTexture(px, n, n, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  shared = t;
  return t;
}
