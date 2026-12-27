import * as THREE from 'three';
import { PartState, type Part } from '../sim/parts';
import SHEET from './textures/fracture.webp';

/**
 * Broken faces. When a piece of the house goes, whatever it was built against shows the inside of
 * the material there: torn clay, stones in concrete, chalky plaster, splintered wood. This file
 * keeps track of which faces those are, and holds the texture they show (baked by scripts/fracture).
 */

const TILE = 128;

/** The texture, one layer per material: slope across and up in red and green, tone in blue, relief in alpha. */
export const fracture: { value: THREE.DataArrayTexture } = { value: layers(new Uint8Array([128, 128, 128, 128]), 1, 1) };

function layers(px: Uint8Array<ArrayBuffer>, size: number, count: number): THREE.DataArrayTexture {
  const t = new THREE.DataArrayTexture(px, size, size, count);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** The sheet holds relief (left) and tone (right), one row per material. Slopes are worked out from the relief. */
export function unpack(sheet: Uint8ClampedArray, n = TILE): Uint8Array<ArrayBuffer> {
  const count = sheet.length / 4 / (n * 2) / n;
  const px = new Uint8Array(n * n * count * 4);
  for (let l = 0; l < count; l++) {
    const at = (x: number, y: number): number => sheet[(((l * n + ((y + n) % n)) * n * 2 + ((x + n) % n)) * 4)] as number;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const o = ((l * n + y) * n + x) * 4;
        px[o] = Math.max(0, Math.min(255, 128 + (at(x - 1, y) - at(x + 1, y)) * 2));
        px[o + 1] = Math.max(0, Math.min(255, 128 + (at(x, y - 1) - at(x, y + 1)) * 2));
        px[o + 2] = sheet[((l * n + y) * n * 2 + n + x) * 4] as number;
        px[o + 3] = at(x, y);
      }
  }
  return px;
}

let asked = false;

/** Fetches the sheet once per visit. Until it is in (or if it never comes) broken faces are plain fresh material. */
export function loadFracture(): void {
  if (asked) return;
  asked = true;
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) return;
    g.drawImage(img, 0, 0);
    const px = unpack(g.getImageData(0, 0, c.width, c.height).data);
    fracture.value.dispose();
    fracture.value = layers(px, TILE, px.length / (TILE * TILE * 4));
  };
  img.src = SHEET;
}

/** What breaks away from what: bricks, blocks and lintels are one mass, a floor only tears from floor. */
function mass(p: Part): number {
  switch (p.kind) {
    case 'brick':
    case 'foundation':
    case 'lintel':
      return 1;
    case 'partition':
      return 2;
    case 'floor':
      return 3;
    case 'deck':
      return 4;
    default:
      return 0;
  }
}

/** Faces as bits: +x 1, -x 2, +y 4, -y 8, +z 16, -z 32. */
const opposite = (bit: number): number => (bit & 0b010101 ? bit << 1 : bit >> 1);

export class Breaks {
  /** Per part: the parts it was built against, and the face they meet at. */
  private readonly touch: Array<Array<[number, number]>>;
  private readonly seen: Uint8Array;
  /** Per part: its broken faces. */
  readonly faces: Uint8Array;

  constructor(private readonly parts: Part[]) {
    this.touch = parts.map(() => []);
    this.seen = new Uint8Array(parts.length);
    this.faces = new Uint8Array(parts.length);
    const list = parts.filter((p) => mass(p) > 0).sort((a, b) => a.x - a.hx - (b.x - b.hx));
    for (let i = 0; i < list.length; i++) {
      const a = list[i] as Part;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j] as Part;
        if (b.x - b.hx > a.x + a.hx + 0.03) break;
        const bit = contact(a, b);
        if (!bit) continue;
        (this.touch[a.id] as Array<[number, number]>).push([b.id, bit]);
        (this.touch[b.id] as Array<[number, number]>).push([a.id, opposite(bit)]);
      }
    }
  }

  /** Looks for pieces that have come loose or gone since last time, and reports each part whose broken faces changed. */
  update(changed: (part: number) => void): void {
    for (const p of this.parts) {
      if (p.state === this.seen[p.id]) continue;
      const stood = this.seen[p.id] === PartState.Intact;
      this.seen[p.id] = p.state;
      if (!stood) continue;
      let own = 0;
      for (const [id, bit] of this.touch[p.id] as Array<[number, number]>) {
        own |= bit;
        const was = this.faces[id] as number;
        this.faces[id] = was | opposite(bit);
        if (this.faces[id] !== was) changed(id);
      }
      if (own !== this.faces[p.id]) {
        this.faces[p.id] = own;
        changed(p.id);
      }
    }
  }
}

/** The face of a that b is built against, or 0. */
export function contact(a: Part, b: Part): number {
  if (mass(a) !== mass(b) || a.rot !== b.rot) return 0;
  // Into a's own frame: only roof pieces are tilted, about x.
  const c = Math.cos(a.rot);
  const s = Math.sin(a.rot);
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const d = [b.x - a.x, c * dy + s * dz, c * dz - s * dy];
  const h = [a.hx + b.hx, a.hy + b.hy, a.hz + b.hz];
  let face = 0;
  for (let k = 0; k < 3; k++) {
    const gap = Math.abs(d[k] as number) - (h[k] as number);
    if (Math.abs(gap) < 0.03 && !face) face = (d[k] as number) > 0 ? 1 << (k * 2) : 2 << (k * 2);
    else if (gap > -0.05) return 0;
  }
  return face;
}
