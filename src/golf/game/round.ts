import type { RoundSetup } from '../sim/dynamite-round';
import { hashString } from '../sim/math';
import { dynamiteDef, dynamiteSetup } from './dynamite';
import { HOUSES, getHouse, type HouseDef } from './houses';

/**
 * A round of Dynamite Golf: the houses are the holes, the sticks are the strokes. One bag of sticks
 * goes down the whole street. Every house that comes down pays its par back into the bag, so what is
 * left in it is always the starting bag less the score to par: one under is one stick up. The combo
 * carries from house to house, and hitting the crate clean takes a stroke off. An empty bag with
 * the house still standing ends the round there.
 *
 * All of it is plain data and pure functions; the save keeps the round so it can be put down
 * and picked up, and the play screen runs one house of it at a time.
 */

export type RoundKind = 'street' | 'daily';

export interface Hole {
  /** Throws it took to do the job. */
  used: number;
  /** The crate was hit clean: one stroke off. */
  crate: boolean;
}

export interface StreetRound {
  kind: RoundKind;
  /** The day of a daily round (YYYY-MM-DD), '' for the street. */
  day: string;
  seed: number;
  houses: string[];
  /** One entry a house brought down, in order. The next house is houses[card.length]. */
  card: Hole[];
  /** GOOD-or-better hits in a row, carried in from the last house. */
  combo: number;
  /** Sticks already thrown at the house in play. Leaving and coming back does not give them back. */
  spent: number;
  /** The bag ran out, or the player called it. */
  bust: boolean;
}

/** Sticks in the bag on the first tee. Tuned with `pnpm round`. */
export const BAG: Record<RoundKind, number> = { street: 8, daily: 6 };
/** Houses in a daily round. */
export const DAILY_HOUSES = 5;

export function newStreetRound(seed: number): StreetRound {
  return { kind: 'street', day: '', seed: seed >>> 0, houses: HOUSES.map((h) => h.id), card: [], combo: 0, spent: 0, bust: false };
}

/** The same five houses and the same throws for everybody that day, smallest house first. */
export function newDailyRound(day: string): StreetRound {
  const seed = hashString(`round:${day}`);
  const picked = HOUSES.map((h, i) => ({ i, id: h.id, k: hashString(`${seed}:${h.id}`) }))
    .sort((a, b) => a.k - b.k)
    .slice(0, DAILY_HOUSES)
    .sort((a, b) => a.i - b.i);
  return { kind: 'daily', day, seed, houses: picked.map((p) => p.id), card: [], combo: 0, spent: 0, bust: false };
}

const parOf = (id: string): number => dynamiteDef(getHouse(id) as HouseDef).par;

/** What a house goes down on the card as. */
export const strokes = (h: Hole): number => h.used - (h.crate ? 1 : 0);

/** Score to par over the houses that are down. */
export function toPar(r: StreetRound): number {
  return r.card.reduce((n, h, i) => n + strokes(h) - parOf(r.houses[i] as string), 0);
}

/** Sticks in the bag on the tee of the house in play, before any already thrown at it. */
export function bagOf(r: StreetRound): number {
  return BAG[r.kind] - toPar(r);
}

export function finished(r: StreetRound): boolean {
  return r.card.length >= r.houses.length;
}

export function over(r: StreetRound): boolean {
  return r.bust || finished(r);
}

/** The house in play, or undefined once the round is over. */
export function houseInPlay(r: StreetRound): HouseDef | undefined {
  return over(r) ? undefined : getHouse(r.houses[r.card.length] as string);
}

export function parTotal(r: StreetRound): number {
  return r.houses.reduce((n, id) => n + parOf(id), 0);
}

/** The house in play as data the simulation can run: the bag is the budget. */
export function roundSetup(r: StreetRound, opts: { firstEver?: boolean; lead?: number } = {}): RoundSetup {
  const h = houseInPlay(r) as HouseDef;
  const seed = hashString(`${r.seed}:${r.card.length}:${h.id}`);
  return { ...dynamiteSetup(h, seed, opts), throws: Math.max(1, bagOf(r) - r.spent), pace: dynamiteDef(h).throws, combo: r.combo };
}

/** Sticks thrown at the house in play so far. The last one is never booked early, so a round always resumes with a throw. */
export function spend(r: StreetRound, thrown: number): void {
  r.spent = Math.max(0, Math.min(thrown, bagOf(r) - 1));
}

/** The house is down: it goes on the card, and pays its par. */
export function holeOut(r: StreetRound, used: number, crate: boolean, combo: number): void {
  r.card.push({ used, crate });
  r.combo = combo;
  r.spent = 0;
}

/** Golf's words for a score on one house. */
export function scoreWord(d: number): string {
  if (d <= -4) return 'CONDOR';
  if (d === -3) return 'ALBATROSS';
  if (d === -2) return 'EAGLE';
  if (d === -1) return 'BIRDIE';
  if (d === 0) return 'PAR';
  if (d === 1) return 'BOGEY';
  if (d === 2) return 'DOUBLE BOGEY';
  return `${d} OVER`;
}

/** A score to par the way a leaderboard writes it, with a true minus. */
export function fmtPar(d: number): string {
  return d === 0 ? 'E' : d < 0 ? `−${-d}` : `+${d}`;
}

/** The same score in words, for a screen reader and a sentence. */
export function sayPar(d: number): string {
  return d === 0 ? 'level par' : `${Math.abs(d)} ${d < 0 ? 'under' : 'over'} par`;
}

/** A round's result: how far it got, then the score. */
export interface RoundBest {
  houses: number;
  toPar: number;
}

/** Further down the street beats a better score; at the same house the lower score wins. */
export function beats(a: RoundBest, b: RoundBest | null): boolean {
  return !b || a.houses > b.houses || (a.houses === b.houses && a.toPar < b.toPar);
}

export const resultOf = (r: StreetRound): RoundBest => ({ houses: r.card.length, toPar: toPar(r) });

const int = (v: unknown, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.floor(v))) : lo);

/** A round read from a save, or null if it does not add up. */
export function normalizeRound(v: unknown): StreetRound | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const kind = o.kind === 'daily' ? 'daily' : o.kind === 'street' ? 'street' : null;
  if (!kind || typeof o.seed !== 'number' || !Array.isArray(o.card)) return null;
  const day = typeof o.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.day) ? o.day : '';
  if (kind === 'daily' && !day) return null;
  // The houses follow from the kind and the day; they are never trusted from the save.
  const r = kind === 'daily' ? newDailyRound(day) : newStreetRound(o.seed);
  for (const h of o.card.slice(0, r.houses.length)) {
    const q = (h ?? {}) as Record<string, unknown>;
    r.card.push({ used: int(q.used, 1, 99), crate: q.crate === true });
    if (bagOf(r) < 1) return null;
  }
  r.combo = int(o.combo, 0, 999);
  r.bust = o.bust === true;
  if (!over(r)) spend(r, int(o.spent, 0, 99));
  return r;
}

export function normalizeBest(v: unknown): RoundBest | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const houses = int(o.houses, 0, HOUSES.length);
  return houses > 0 ? { houses, toPar: int(o.toPar, -99, 99) } : null;
}
