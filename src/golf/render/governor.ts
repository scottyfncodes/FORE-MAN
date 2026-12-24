/** Frames looked at before each decision, or fewer once they have taken this long (ms). */
const WINDOW = 80;
const LONG = 1600;
const FEWEST = 7;
/** A typical frame slower than this (ms) and the picture is costing the game its feel. */
const SLOW = 22;
const STEP = 0.8;
/** Slower than this (ms) there is no graphics chip to speak of: the picture gives way as far as FLOOR. */
const CRAWL = 90;
const FLOOR = 0.5;

const KEY = 'foreman:held-ratio';

/** The resolution this device has been held to in this tab, or Infinity: the next screen starts there. */
export function heldRatio(): number {
  try {
    return Number(sessionStorage.getItem(KEY)) || Infinity;
  } catch {
    return Infinity;
  }
}

export function holdRatio(ratio: number): void {
  try {
    if (ratio === Infinity) sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, String(ratio));
  } catch {
    // Storage is off (some private modes): every screen finds its own way down.
  }
}

/**
 * Holds the frame rate on phones that cannot keep up, by drawing fewer pixels. It drops the
 * resolution a step, looks again, and if that bought nothing (a phone saving battery runs at 30
 * whatever is drawn) it puts the step back and leaves the picture alone from then on.
 * A device that crawls has no such cap on it, so there it keeps going down.
 * It goes by the middle frame of the window, so a level loading or a tab coming back is not a slow picture.
 */
export class Governor {
  private last = 0;
  private sum = 0;
  private times: number[] = [];
  private before = 0;
  private settled = false;

  constructor(
    private ratio: number,
    private readonly min = 0.95,
  ) {}

  /** Call once a frame with the time in ms. Returns the new pixel ratio when it changes, else null. */
  tick(now: number): number | null {
    const dt = now - this.last;
    const first = !this.last;
    this.last = now;
    if (this.settled || first || dt <= 0) return null;
    this.times.push(dt);
    this.sum += dt;
    const n = this.times.length;
    if (n < WINDOW && (n < FEWEST || this.sum < LONG)) return null;
    const typical = this.times.sort((a, b) => a - b)[n >> 1] as number;
    this.times = [];
    this.sum = 0;
    const crawling = typical > CRAWL;
    if (this.before && !crawling && typical > this.before * 0.93) {
      this.settled = true;
      this.ratio /= STEP;
      return this.ratio;
    }
    if (typical <= SLOW || this.ratio * STEP < (crawling ? FLOOR : this.min)) {
      this.before = 0;
      return null;
    }
    this.before = typical;
    this.ratio *= STEP;
    return this.ratio;
  }
}
