import { describe, expect, it } from 'vitest';
import { HOUSES } from '../src/golf/game/houses';
import { Breaks, contact, unpack } from '../src/golf/render/fracture';
import { PartState, type Part } from '../src/golf/sim/parts';
import { World } from '../src/golf/sim/world';

const brick = (id: number, x: number, y: number, z = 0): Part => ({ id, kind: 'brick', mat: 'brick', x, y, z, hx: 0.3, hy: 0.15, hz: 0.15, rot: 0, state: PartState.Intact }) as Part;

describe('broken faces', () => {
  it('knows which face two pieces meet at', () => {
    const a = brick(0, 0, 0);
    expect(contact(a, brick(1, 0.6, 0))).toBe(1);
    expect(contact(a, brick(1, -0.6, 0))).toBe(2);
    expect(contact(a, brick(1, 0.3, 0.3))).toBe(4);
    expect(contact(a, brick(1, 0.3, -0.3))).toBe(8);
    expect(contact(a, brick(1, 0, 0, 0.3))).toBe(16);
    expect(contact(a, brick(1, 0, 0, -0.3))).toBe(32);
    // Only a corner in common, a gap between, or a different material: nothing to tear.
    expect(contact(a, brick(1, 0.6, 0.3))).toBe(0);
    expect(contact(a, brick(1, 0.7, 0))).toBe(0);
    expect(contact(a, { ...brick(1, 0.6, 0), kind: 'glass' })).toBe(0);
  });

  it('finds the joint between two tilted roof sections', () => {
    const deck = (x: number, rot: number): Part => ({ ...brick(0, x, 5, -2), kind: 'deck', hx: 1.2, hy: 0.05, hz: 2.4, rot });
    expect(contact(deck(0, 0.6), deck(2.42, 0.6))).toBe(1);
    expect(contact(deck(0, 0.6), deck(2.42, -0.6))).toBe(0);
  });

  it('breaks the faces round a piece that goes, and its own, once', () => {
    const parts = [brick(0, 0, 0), brick(1, 0.6, 0), brick(2, 1.2, 0), brick(3, 0.3, 0.3)];
    const b = new Breaks(parts);
    const seen: number[] = [];
    b.update((id) => seen.push(id));
    expect(seen).toEqual([]);
    (parts[1] as Part).state = PartState.Falling;
    b.update((id) => seen.push(id));
    expect([...b.faces]).toEqual([1, 2 | 1 | 4, 2, 8]);
    expect(seen.sort()).toEqual([0, 1, 2, 3]);
    // Landing and breaking up change nothing more.
    (parts[1] as Part).state = PartState.Rubble;
    b.update((id) => seen.push(id));
    expect(seen).toHaveLength(4);
  });

  it('leaves a standing house whole, and every wall brick is built against something', () => {
    const h = HOUSES[6] as (typeof HOUSES)[number];
    const w = new World(h.spec, h.yard);
    const b = new Breaks(w.parts);
    b.update(() => expect.unreachable());
    const bricks = w.parts.filter((p) => p.kind === 'brick');
    for (const p of bricks) p.state = PartState.Falling;
    b.update(() => undefined);
    expect(bricks.filter((p) => b.faces[p.id] === 0)).toHaveLength(0);
  });
});

it('unpacks the sheet into slope, tone and relief, wrapping at the edges', () => {
  // One 2 x 2 tile: relief 100 200 / 100 200, tone 10 20 / 30 40.
  const grey = [100, 200, 10, 20, 100, 200, 30, 40];
  const px = unpack(new Uint8ClampedArray(grey.flatMap((v) => [v, v, v, 255])), 2);
  expect([...px]).toEqual([128, 128, 10, 100, 128, 128, 20, 200, 128, 128, 30, 100, 128, 128, 40, 200]);
});
