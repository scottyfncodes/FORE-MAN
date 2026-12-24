import { describe, expect, it } from 'vitest';
import { Governor } from '../src/golf/render/governor';

/** Runs a phone whose frame time depends on the pixel ratio; returns every ratio it was given. */
function run(cost: (ratio: number) => number, frames = 1000, start = 2): number[] {
  const g = new Governor(start);
  const seen = [start];
  let now = 1000;
  for (let i = 0; i < frames; i++) {
    now += cost(seen[seen.length - 1] as number);
    const r = g.tick(now);
    if (r !== null) seen.push(r);
  }
  return seen;
}

describe('resolution governor', () => {
  it('leaves a phone that keeps up alone', () => {
    expect(run(() => 16.7)).toEqual([2]);
  });

  it('steps down until the frame rate holds, and has a floor', () => {
    const held = run((r) => 8 + r * r * 6);
    expect(held.at(-1)).toBeCloseTo(1.28);
    expect(Math.min(...run((r) => 40 + r * r * 10))).toBeGreaterThanOrEqual(0.95);
  });

  it('puts the picture back when fewer pixels buy nothing', () => {
    const capped = run(() => 33.3);
    expect(capped).toHaveLength(3);
    expect(capped.at(-1)).toBeCloseTo(2);
  });

  it('goes further down for a device that crawls, even from a ratio of one', () => {
    const seen = run((r) => 150 + r * r * 100, 200, 1);
    expect(seen.at(-1)).toBeCloseTo(0.512);
    // Some of the time going elsewhere is no reason to give the pixels back.
    expect([...seen].sort((a, b) => b - a)).toEqual(seen);
  });

  it('is not fooled by the odd long frame', () => {
    let i = 0;
    expect(run(() => (++i % 20 === 0 ? 900 : 16.7))).toEqual([2]);
  });

  it('acts within a couple of seconds on something very slow', () => {
    expect(run((r) => 100 + r * r * 100, 8).length).toBeGreaterThan(1);
  });
});
