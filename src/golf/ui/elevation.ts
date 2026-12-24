import { h } from '../../ui/dom';
import type { HouseDef } from '../game/houses';
import { buildLevel } from '../sim/house';

/** Metres across the drawing: the widest house on the street and a little ground. One scale for all, so they grow down the list. */
const ACROSS = 16;
const W = 84;
const H = 74;

const css = (c: number, k: number): string => `rgb(${[16, 8, 0].map((s) => Math.min(255, Math.round(((c >> s) & 255) * k))).join(',')})`;

/**
 * The house from the street, drawn from the parts it is built of. A house that is not open yet is
 * only its outline.
 */
export function elevation(house: HouseDef, open: boolean): HTMLElement {
  const canvas = h('canvas', { class: 'dd-row-house', 'aria-hidden': 'true' }) as HTMLCanvasElement;
  canvas.width = W * 2;
  canvas.height = H * 2;
  // After the page is up: ten houses are a few thousand bricks.
  setTimeout(() => {
    const g = canvas.getContext('2d');
    if (!g) return;
    const s = canvas.width / ACROSS;
    const ground = canvas.height - 6;
    const parts = buildLevel(house.spec, { trees: [], decor: [] }).parts.filter((p) => p.house && p.kind !== 'decor');
    // Back to front; tiles lie on top of the deck that carries them.
    const near = (p: (typeof parts)[number]): number => p.z + p.hz + (p.kind === 'tile' || p.kind === 'ridge' ? 10 : 0);
    parts.sort((a, b) => near(a) - near(b));
    for (const p of parts) {
      const hy = Math.abs(p.hy * Math.cos(p.rot)) + Math.abs(p.hz * Math.sin(p.rot));
      // Each brick its own shade, as it is on the wall.
      const k = 0.9 + ((p.id * 37) % 11) * 0.018;
      g.fillStyle = !open ? '#cdbf9f' : p.kind === 'glass' ? '#3f5a68' : css(p.color, k);
      g.fillRect(canvas.width / 2 + (p.x - p.hx) * s, ground - (p.y + hy) * s, p.hx * 2 * s + 0.6, hy * 2 * s + 0.6);
    }
    g.fillStyle = open ? '#8f8a45' : '#cdbf9f';
    g.fillRect(0, ground, canvas.width, 3);
  }, 30);
  return canvas;
}
