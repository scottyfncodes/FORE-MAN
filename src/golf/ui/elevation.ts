import { h } from '../../ui/dom';
import { FOUNDATION_TOP, STOREY_H, buildLevel, type HouseSpec } from '../sim/house';

/** Metres across the drawing: the widest house on the street and a little ground. One scale for all, so they grow down the list. */
const ACROSS = 16;
const W = 84;
const H = 74;

const css = (c: number, k: number): string => `rgb(${[16, 8, 0].map((s) => Math.min(255, Math.round(((c >> s) & 255) * k))).join(',')})`;

/** Paints a house square on from the parts it is built of, standing at `cx` on `ground`, `s` pixels to the metre. */
function paint(g: CanvasRenderingContext2D, spec: HouseSpec, cx: number, ground: number, s: number, open = true): void {
  const parts = buildLevel(spec, { trees: [], decor: [] }).parts.filter((p) => p.house && p.kind !== 'decor');
  // Back to front; tiles lie on top of the deck that carries them.
  const near = (p: (typeof parts)[number]): number => p.z + p.hz + (p.kind === 'tile' || p.kind === 'ridge' ? 10 : 0);
  parts.sort((a, b) => near(a) - near(b));
  for (const p of parts) {
    const hy = Math.abs(p.hy * Math.cos(p.rot)) + Math.abs(p.hz * Math.sin(p.rot));
    // Each brick its own shade, as it is on the wall.
    const k = 0.9 + ((p.id * 37) % 11) * 0.018;
    g.fillStyle = !open ? '#cdbf9f' : p.kind === 'glass' ? '#3f5a68' : css(p.color, k);
    g.fillRect(cx + (p.x - p.hx) * s, ground - (p.y + hy) * s, p.hx * 2 * s + 0.6, hy * 2 * s + 0.6);
  }
}

/**
 * The house from the street, drawn from the parts it is built of. A house that is not open yet is
 * only its outline.
 */
export function elevation(house: { spec: HouseSpec }, open: boolean): HTMLElement {
  const canvas = h('canvas', { class: 'dd-row-house', 'aria-hidden': 'true' }) as HTMLCanvasElement;
  canvas.width = W * 2;
  canvas.height = H * 2;
  // After the page is up: ten houses are a few thousand bricks.
  setTimeout(() => {
    const g = canvas.getContext('2d');
    if (!g) return;
    const ground = canvas.height - 6;
    paint(g, house.spec, canvas.width / 2, ground, canvas.width / ACROSS, open);
    g.fillStyle = open ? '#8f8a45' : '#cdbf9f';
    g.fillRect(0, ground, canvas.width, 3);
  }, 30);
  return canvas;
}

/** Metres of open ground between the houses of a skyline, and the least the drawing covers: a short course does not get giant houses. */
const GAP = 2.4;
const LEAST = 48;
/** Roof and chimney above the top of the walls (m). */
const ROOF = 3.8;

/** A whole course from the road: its houses in the order they are played, on one line of ground. */
export function skyline(houses: ReadonlyArray<{ spec: HouseSpec }>, delay = 30): HTMLElement {
  const canvas = h('canvas', { class: 'gc-skyline', 'aria-hidden': 'true' }) as HTMLCanvasElement;
  const widths = houses.map((x) => (x.spec.width ?? 9) + 1);
  const run = widths.reduce((a, b) => a + b, 0) + GAP * (houses.length + 1);
  canvas.width = 1200;
  const tallest = Math.max(...houses.map((x) => x.spec.storeys));
  canvas.height = Math.round(1200 * ((FOUNDATION_TOP + tallest * STOREY_H + ROOF) / Math.max(LEAST, run))) + 6;
  setTimeout(() => {
    const g = canvas.getContext('2d');
    if (!g) return;
    const s = canvas.width / Math.max(LEAST, run);
    const ground = canvas.height - 6;
    let x = GAP + Math.max(0, LEAST - run) / 2;
    houses.forEach((hd, i) => {
      const w = widths[i] as number;
      paint(g, hd.spec, (x + w / 2) * s, ground, s);
      x += w + GAP;
    });
    g.fillStyle = '#221b14';
    g.fillRect(0, ground, canvas.width, 4);
  }, delay);
  return canvas;
}
