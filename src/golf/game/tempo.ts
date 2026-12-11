import { STRIKE } from '../sim/strike';

/**
 * The strike's timing. From the moment the thumb goes down, a pulse closes in
 * on the power ring at a steady tempo; it meets the ring on each beat. Letting
 * go on the beat, inside the sweet-spot band, is a PURE strike. Letting go
 * before the pulse gets there is early, after it is late, and the miss grows
 * with the time off the beat (sim/strike.ts says what that does to the ball).
 * Pure numbers, no DOM, so the play screen, the tests and the bots share them.
 */

export const TEMPO = {
  /** One beat (ms): a steady swing tempo, slow enough to pull back and wait for it. */
  periodMs: 1100,
  /**
   * The first beat comes this long after the thumb goes down (ms): time to pull back, and the
   * pulse closes in at the same speed as every later beat, after a short wait at the edge.
   */
  firstBeatMs: 950,
};

/** Half the width of the sweet-spot band (ms either side of the beat). */
export const PURE_MS = (STRIKE.pure * TEMPO.periodMs) / 2;

/** Time (ms since the touch) of the beat nearest to t, never before the first. */
export function nearestBeat(t: number): number {
  const { periodMs: P, firstBeatMs: B } = TEMPO;
  if (t <= B) return B;
  return B + Math.round((t - B) / P) * P;
}

/**
 * The strike for a release t ms after the touch: the time off the nearest beat as a share of half
 * a beat, -1 (early) .. 1 (late). Before the first beat a release is early by however long it was
 * left to go, up to a whole half beat.
 */
export function strikeAt(t: number): number {
  const half = TEMPO.periodMs / 2;
  const off = (t - nearestBeat(t)) / half;
  return Math.max(-1, Math.min(1, off));
}

/** The release time (ms after the touch) that gives a strike: the inverse of strikeAt on the first beat. */
export function releaseFor(strike: number): number {
  return TEMPO.firstBeatMs + (strike * TEMPO.periodMs) / 2;
}

/**
 * Where the pulse is at t ms after the touch, for drawing it: `approach` runs 1 (at the edge,
 * half a beat out) down to 0 on the beat; after the beat it goes negative to -1 as the pulse
 * passes inside the ring and fades. `inBand` is true while a release would be pure.
 */
export function pulseAt(t: number): { approach: number; inBand: boolean } {
  const s = strikeAt(t);
  return { approach: -s, inBand: Math.abs(s) <= STRIKE.pure };
}
