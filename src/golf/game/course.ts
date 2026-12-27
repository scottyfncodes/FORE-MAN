import type { HouseDamage } from '../sim/world';
import { Rng, hashString } from '../sim/math';
import { COURSES, HOLES, getCourse, getHole, type CourseId, type HoleDef } from './holes';
import { scoreWord } from './round';

/**
 * A round of golf: which holes, the card so far, and the hole in play as it was left. Plain data
 * and pure functions; the save keeps the round, so it can be put down and picked up mid-hole with
 * the damage still done.
 */

/** A course played from the first tee, or the three holes of the day. */
export type RoundId = CourseId | 'daily';

export interface HoleScore {
  strokes: number;
  /** The house was still up at the limit, and the ball was picked up. */
  up: boolean;
}

export interface GolfRound {
  id: RoundId;
  /** The day of a daily round (YYYY-MM-DD), '' for a course. */
  day: string;
  holes: string[];
  /** One score a hole, in order. The hole in play is holes[card.length]. */
  card: HoleScore[];
  /** Strokes already played on the hole in play, and what they did to the house. */
  strokes: number;
  damage: HouseDamage | null;
}

/** Holes in a daily round. */
export const DAILY_HOLES = 3;

/** The most strokes a hole can cost: at double par you pick up, card it, and walk on. */
export const limitOf = (h: HoleDef): number => h.par * 2;

const blank = (id: RoundId, day: string, holes: string[]): GolfRound => ({ id, day, holes, card: [], strokes: 0, damage: null });

/** The three holes of the day, the same for everybody: a short one, a middling one and a long one, from the two full courses. */
export function dailyHoles(day: string): string[] {
  const pool = COURSES.filter((c) => c.id !== 'short').flatMap((c) => c.holes);
  const rng = new Rng(hashString(`golf:${day}`));
  const byPar = [...pool].sort((a, b) => a.par - b.par || HOLES.indexOf(a) - HOLES.indexOf(b));
  const n = byPar.length / DAILY_HOLES;
  return Array.from({ length: DAILY_HOLES }, (_, k) => {
    const from = byPar.slice(Math.round(k * n), Math.round((k + 1) * n));
    return (from[Math.floor(rng.next() * from.length)] as HoleDef).id;
  });
}

export function newRound(id: RoundId, day = ''): GolfRound {
  return id === 'daily' ? blank(id, day, dailyHoles(day)) : blank(id, '', (getCourse(id) as NonNullable<ReturnType<typeof getCourse>>).holes.map((h) => h.id));
}

const holeAt = (r: GolfRound, i: number): HoleDef => getHole(r.holes[i] as string) as HoleDef;

export const roundOver = (r: GolfRound): boolean => r.card.length >= r.holes.length;
/** The hole in play, or undefined once the round is over. */
export const holeInPlay = (r: GolfRound): HoleDef | undefined => (roundOver(r) ? undefined : holeAt(r, r.card.length));
export const strokesOf = (r: GolfRound): number => r.card.reduce((n, s) => n + s.strokes, 0);
export const parFor = (holes: readonly string[]): number => holes.reduce((n, id) => n + (getHole(id) as HoleDef).par, 0);
/** Score to par over the holes on the card. */
export const roundToPar = (r: GolfRound): number => strokesOf(r) - parFor(r.holes.slice(0, r.card.length));
/** A round nobody has played a stroke of yet. */
export const untouched = (r: GolfRound): boolean => !r.card.length && !r.strokes;

/** The hole is over: it goes on the card and the next one is up. */
export function cardHole(r: GolfRound, strokes: number, up: boolean): void {
  r.card.push({ strokes, up });
  r.strokes = 0;
  r.damage = null;
}

/** What a score on one hole is called. */
export function scoreName(strokes: number, par: number, up = false): string {
  if (up) return 'PICKED UP';
  if (strokes === 1) return 'HOLE IN ONE';
  const d = strokes - par;
  return d === 3 ? 'TRIPLE BOGEY' : scoreWord(d);
}

const int = (v: unknown, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.floor(v))) : lo);

/** One score read from a save, held to what the hole allows. */
function normalizeScore(v: unknown, h: HoleDef): HoleScore {
  const o = (v ?? {}) as Record<string, unknown>;
  return { strokes: int(o.strokes, 1, limitOf(h)), up: o.up === true };
}

/** Damage read from a save: anything that is not a clean list is dropped, and the house stands whole again. */
export function normalizeDamage(v: unknown): HouseDamage | null {
  const o = (v ?? {}) as Record<string, unknown>;
  const whole = (x: unknown): x is number => Number.isInteger(x) && (x as number) >= 0;
  if (!Array.isArray(o.gone) || !Array.isArray(o.worn) || !o.gone.every(whole)) return null;
  if (!o.worn.every((x) => Array.isArray(x) && x.length === 2 && whole(x[0]) && typeof x[1] === 'number' && Number.isFinite(x[1]) && x[1] > 0)) return null;
  return { gone: [...(o.gone as number[])], worn: (o.worn as Array<[number, number]>).map(([a, b]) => [a, b]) };
}

/** A round read from a save, or null if it does not add up. The holes follow from the course and the day; they are never trusted. */
export function normalizeGolfRound(v: unknown): GolfRound | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const id = o.id === 'daily' || (typeof o.id === 'string' && getCourse(o.id)) ? (o.id as RoundId) : null;
  if (!id || !Array.isArray(o.card)) return null;
  const day = typeof o.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.day) ? o.day : '';
  if (id === 'daily' && !day) return null;
  const r = newRound(id, day);
  o.card.slice(0, r.holes.length).forEach((s, i) => r.card.push(normalizeScore(s, holeAt(r, i))));
  const h = holeInPlay(r);
  if (!h) return r;
  r.damage = normalizeDamage(o.damage);
  // The last stroke is never booked early, so a round always resumes with a shot to play.
  r.strokes = int(o.strokes, 0, limitOf(h) - 1);
  return r;
}
