/** Frames looked at before each decision. */
const WINDOW = 80;
/** Slower than this on average (ms) and the picture is costing the game its feel. */
const SLOW = 22;
const STEP = 0.8;

/**
 * Holds the frame rate on phones that cannot keep up, by drawing fewer pixels. It drops the
 * resolution a step, looks again, and if that bought nothing (a phone saving battery runs at 30
 * whatever is drawn) it puts the step back and leaves the picture alone from then on.
 */
export class Governor {
  private last = 0;
  private sum = 0;
  private n = 0;
  private before = 0;
  private settled = false;

  constructor(
    private ratio: number,
    private readonly min = 1,
  ) {}

  /** Call once a frame with the time in ms. Returns the new pixel ratio when it changes, else null. */
  tick(now: number): number | null {
    const dt = now - this.last;
    this.last = now;
    // A gap is the tab coming back or a level loading, not a slow picture.
    if (this.settled || dt > 160 || dt <= 0) return null;
    this.sum += dt;
    if (++this.n < WINDOW) return null;
    const avg = this.sum / this.n;
    this.sum = this.n = 0;
    if (this.before && avg > this.before * 0.93) {
      this.settled = true;
      this.ratio /= STEP;
      return this.ratio;
    }
    if (avg <= SLOW || this.ratio * STEP < this.min) {
      this.before = 0;
      return null;
    }
    this.before = avg;
    this.ratio *= STEP;
    return this.ratio;
  }
}
