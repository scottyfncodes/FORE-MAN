import { pickStorage, type StorageLike } from '../game/save';
import { cardHole, limitOf, newRound, normalizeGolfRound, roundOver, strokesOf, type GolfRound, type RoundId } from './game/course';
import { COURSES, HOLES, getHole, type CourseId, type HoleDef } from './game/holes';
import { HOUSES, type HouseDef } from './game/houses';
import { beats, newDailyRound, newStreetRound, normalizeBest, normalizeRound, over, resultOf, type RoundBest, type RoundKind, type StreetRound } from './game/round';
import { REWARD, SPECIALS, emptyEconomy, type Economy } from './game/rewards';
import { OPENERS, addOpener, type Opener } from './game/demolition';
import type { BallId } from './sim/balls';
import { CAMPAIGN, type LevelDef } from './sim/levels';
import { CLUBS, type ClubId } from './sim/shot';

/**
 * Golf progress, stored under its own key so the crew-contracts save is
 * never read, changed or reset by the golf game. Validated field by field
 * on load; a bad save falls back to a fresh one without losing the old text
 * (it is only overwritten once there is real progress to keep).
 *
 * Version 2 adds the PLAY campaign: which houses are open and finished, the
 * special balls in the bag and which hidden balls each house has given up.
 * Every attempt starts on a fresh house, so no damage is kept.
 *
 * Version 3 adds Dynamite Golf: its own run down the same street, with its own stars, records and
 * open houses. Nothing of the Classic campaign is read or changed by it; a v2 save loads with
 * everything it had and a fresh dynamite section.
 *
 * The courses (demolition golf, the front door) keep their own section: rounds under way, the best
 * card on each course, and the best score on each hole. Added in place: a save without it starts it
 * fresh, and nothing older is touched.
 *
 * House in One, the placed game (demolition), keeps its own section the same way, added in place: a save without
 * one starts it fresh, and nothing else is read or changed by it.
 */

export const GOLF_SAVE_KEY = 'demo-day:golf';
export const GOLF_SAVE_VERSION = 3;
/** Where older versions kept each house's damage. Nothing reads these any more; they are cleared on load. */
export const legacyHouseKey = (id: string): string => `${GOLF_SAVE_KEY}:house:${id}`;

export interface HouseRecord {
  /** Shots taken on the current attempt at this house. */
  shots: number;
  /** The roof job has been done (at least once). */
  done: boolean;
  /** Fewest shots it has ever taken to do the job (0 = never). */
  bestIn: number;
  /** Bricks whose hidden ball has been found. They stay empty on every later attempt. */
  found: number[];
  /** Biggest chain reaction set off by one shot. */
  bestChain: number;
  /** Best star rating earned on this house (0 = not cleared under the shot budget). */
  stars: number;
}

export interface CampaignSave {
  /** House the player is on. */
  current: string;
  /** Index of the furthest open house. */
  reached: number;
  houses: Record<string, HouseRecord>;
}

export interface DynamiteRecord {
  /** The roof job has been done inside the throw budget (at least once). */
  done: boolean;
  /** Best star rating (0 = not cleared). */
  stars: number;
  /** Fewest throws it has taken (0 = never). */
  bestIn: number;
  bestStreak: number;
  bestChain: number;
}

export interface DynamiteSave {
  /** House the player is on. */
  current: string;
  /** Index of the furthest open house. */
  reached: number;
  houses: Record<string, DynamiteRecord>;
  /** Rounds started, ever. The very first one opens with a slow lob and the coach lines. */
  rounds: number;
  /** Sticks hit on the first house, ever (counted to TAUGHT_HITS): the coach lines show until the first. */
  taught: number;
  /** Rounds under way, and the best of each kind (the daily's only for its day). Added in place: a save without them has none. */
  street?: StreetRound;
  best?: RoundBest;
  daily?: StreetRound;
  dailyBest?: RoundBest & { day: string };
}

/** The best round on a course, with its card. */
export interface CourseBest {
  strokes: number;
  card: number[];
}

export interface GolfSection {
  /** Rounds under way, one a course at most. Yesterday's daily is over. */
  rounds: Partial<Record<RoundId, GolfRound>>;
  best: Partial<Record<CourseId, CourseBest>>;
  /** The best daily, kept for its day only. */
  daily: (CourseBest & { day: string }) | null;
  /** Fewest strokes a hole has gone down in. */
  holes: Record<string, number>;
  /** Holes in one, ever. */
  aces: number;
  /** The round last played, where the title picks up. */
  last: RoundId;
}

export interface DemolitionRecord {
  /** Fewest shots it has come down in (0 = still up). */
  best: number;
  /** Clubs it has come down in one with. */
  aces: ClubId[];
  /** Attempts that got at least one shot away. */
  tries: number;
  /** The best first shots tried on it, best first: chalked on the wall at the tee. */
  openers: Opener[];
}

export interface DemolitionSave {
  /** House the player is on. */
  current: string;
  /** Index of the furthest open house. */
  reached: number;
  houses: Record<string, DemolitionRecord>;
  /** Shots taken, ever, counted to the end of the coaching. */
  coached: number;
}

export interface LevelRecord {
  attempts: number;
  completions: number;
  bestStars: number;
  bestScore: number;
  /** Fewest shots on a completed run (0 = none yet). */
  bestShots: number;
}

export interface GolfSave {
  version: number;
  levels: Record<string, LevelRecord>;
  /** Daily challenge results by date (YYYY-MM-DD). */
  daily: Record<string, LevelRecord>;
  /** Coach marks on the first level have been completed. */
  coached: boolean;
  campaign: CampaignSave;
  economy: Economy;
  dynamite: DynamiteSave;
  demolition: DemolitionSave;
  golf: GolfSection;
}

export function defaultGolfSave(): GolfSave {
  return { version: GOLF_SAVE_VERSION, levels: {}, daily: {}, coached: false, campaign: { current: (HOUSES[0] as HouseDef).id, reached: 0, houses: {} }, economy: emptyEconomy(), dynamite: { current: (HOUSES[0] as HouseDef).id, reached: 0, houses: {}, rounds: 0, taught: 0 }, demolition: { current: (HOUSES[0] as HouseDef).id, reached: 0, houses: {}, coached: 0 }, golf: { rounds: {}, best: {}, daily: null, holes: {}, aces: 0, last: 'short' } };
}

export function emptyHouseRecord(): HouseRecord {
  return { shots: 0, done: false, bestIn: 0, found: [], bestChain: 0, stars: 0 };
}

export function emptyDynamiteRecord(): DynamiteRecord {
  return { done: false, stars: 0, bestIn: 0, bestStreak: 0, bestChain: 0 };
}

export function emptyDemolitionRecord(): DemolitionRecord {
  return { best: 0, aces: [], tries: 0, openers: [] };
}

/** Shots the coaching lasts. */
export const COACHED_SHOTS = 3;

/** The most first-house hits the save counts. */
export const TAUGHT_HITS = 6;

export function emptyLevelRecord(): LevelRecord {
  return { attempts: 0, completions: 0, bestStars: 0, bestScore: 0, bestShots: 0 };
}

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : d);

function record(v: unknown): LevelRecord | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  return { attempts: num(r.attempts), completions: num(r.completions), bestStars: Math.min(3, num(r.bestStars)), bestScore: num(r.bestScore), bestShots: num(r.bestShots) };
}

export function normalizeGolfSave(raw: unknown): GolfSave | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const out = defaultGolfSave();
  for (const field of ['levels', 'daily'] as const) {
    const src = o[field];
    if (src && typeof src === 'object') {
      for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
        const r = record(v);
        if (r) out[field][k] = r;
      }
    }
  }
  out.coached = o.coached === true;
  const version = num(o.version, 1);
  const camp = o.campaign && typeof o.campaign === 'object' ? (o.campaign as Record<string, unknown>) : null;
  if (camp) {
    out.campaign.reached = Math.min(HOUSES.length - 1, Math.floor(num(camp.reached)));
    const houses = camp.houses && typeof camp.houses === 'object' ? (camp.houses as Record<string, unknown>) : {};
    for (const h of HOUSES) {
      const r = houses[h.id];
      if (!r || typeof r !== 'object') continue;
      const q = r as Record<string, unknown>;
      const found = Array.isArray(q.found) ? q.found.filter((x): x is number => Number.isInteger(x) && (x as number) >= 0).slice(0, 64) : [];
      out.campaign.houses[h.id] = { shots: Math.floor(num(q.shots)), done: q.done === true, bestIn: Math.floor(num(q.bestIn, num(q.doneIn))), found, bestChain: Math.floor(num(q.bestChain)), stars: Math.max(0, Math.min(3, Math.floor(num(q.stars)))) };
    }
    if (typeof camp.current === 'string' && HOUSES.some((h, i) => h.id === camp.current && i <= out.campaign.reached)) out.campaign.current = camp.current;
    else out.campaign.current = (HOUSES[out.campaign.reached] as HouseDef).id;
  } else if (version < 2) {
    // From v1: every old campaign level finished opens one more house, so nobody starts over.
    const finished = CAMPAIGN.filter((l) => (out.levels[l.id]?.completions ?? 0) > 0).length;
    out.campaign.reached = Math.min(HOUSES.length - 1, finished);
    out.campaign.current = (HOUSES[out.campaign.reached] as HouseDef).id;
  }
  const eco = o.economy && typeof o.economy === 'object' ? (o.economy as Record<string, unknown>) : null;
  if (eco) {
    const inv = eco.inventory && typeof eco.inventory === 'object' ? (eco.inventory as Record<string, unknown>) : {};
    for (const b of SPECIALS) {
      const n = Math.min(REWARD.cap, Math.floor(num(inv[b])));
      if (n > 0) out.economy.inventory[b] = n;
    }
  }
  // Dynamite Golf (v3). A save from before it simply has none: it starts fresh, and nothing above is touched.
  const dyn = o.dynamite && typeof o.dynamite === 'object' ? (o.dynamite as Record<string, unknown>) : null;
  if (dyn) {
    out.dynamite.reached = Math.min(HOUSES.length - 1, Math.floor(num(dyn.reached)));
    out.dynamite.rounds = Math.floor(num(dyn.rounds));
    out.dynamite.taught = Math.min(TAUGHT_HITS, Math.floor(num(dyn.taught)));
    const houses = dyn.houses && typeof dyn.houses === 'object' ? (dyn.houses as Record<string, unknown>) : {};
    for (const h of HOUSES) {
      const r = houses[h.id];
      if (!r || typeof r !== 'object') continue;
      const q = r as Record<string, unknown>;
      out.dynamite.houses[h.id] = { done: q.done === true, stars: Math.max(0, Math.min(3, Math.floor(num(q.stars)))), bestIn: Math.floor(num(q.bestIn)), bestStreak: Math.floor(num(q.bestStreak)), bestChain: Math.floor(num(q.bestChain)) };
    }
    out.dynamite.current = typeof dyn.current === 'string' && HOUSES.some((h, i) => h.id === dyn.current && i <= out.dynamite.reached) ? dyn.current : (HOUSES[out.dynamite.reached] as HouseDef).id;
    const street = normalizeRound(dyn.street);
    if (street?.kind === 'street' && !over(street)) out.dynamite.street = street;
    const daily = normalizeRound(dyn.daily);
    if (daily?.kind === 'daily' && !over(daily)) out.dynamite.daily = daily;
    const best = normalizeBest(dyn.best);
    if (best) out.dynamite.best = best;
    const today = normalizeBest(dyn.dailyBest);
    const day = (dyn.dailyBest as { day?: unknown } | undefined)?.day;
    if (today && typeof day === 'string') out.dynamite.dailyBest = { ...today, day };
  }
  const dem = o.demolition && typeof o.demolition === 'object' ? (o.demolition as Record<string, unknown>) : null;
  if (dem) {
    const d = out.demolition;
    d.reached = Math.min(HOUSES.length - 1, Math.floor(num(dem.reached)));
    d.coached = Math.min(COACHED_SHOTS, Math.floor(num(dem.coached)));
    const houses = dem.houses && typeof dem.houses === 'object' ? (dem.houses as Record<string, unknown>) : {};
    for (const h of HOUSES) {
      const r = houses[h.id];
      if (!r || typeof r !== 'object') continue;
      const q = r as Record<string, unknown>;
      const rec = emptyDemolitionRecord();
      rec.best = Math.min(99, Math.floor(num(q.best)));
      rec.tries = Math.floor(num(q.tries));
      rec.aces = Array.isArray(q.aces) ? CLUBS.filter((c) => (q.aces as unknown[]).includes(c)) : [];
      for (const v of Array.isArray(q.openers) ? q.openers.slice(0, OPENERS) : []) {
        const shot = opener(v);
        if (shot) rec.openers = addOpener(rec.openers, shot);
      }
      d.houses[h.id] = rec;
    }
    d.current = typeof dem.current === 'string' && HOUSES.some((h, i) => h.id === dem.current && i <= d.reached) ? dem.current : (HOUSES[d.reached] as HouseDef).id;
  }
  out.golf = normalizeGolfSection(o.golf);
  return out;
}

/** The best card on a list of holes, read from a save: one score a hole, or it is dropped. */
function normalizeCard(v: unknown, holes: readonly string[]): CourseBest | null {
  const card = v && typeof v === 'object' ? (v as Record<string, unknown>).card : null;
  if (!Array.isArray(card) || card.length !== holes.length) return null;
  const clean = card.map((n, i) => Math.max(1, Math.min(limitOf(getHole(holes[i] as string) as HoleDef), Math.floor(num(n)))));
  return { strokes: clean.reduce((a, b) => a + b, 0), card: clean };
}

function normalizeGolfSection(raw: unknown): GolfSection {
  const out = defaultGolfSave().golf;
  if (!raw || typeof raw !== 'object') return out;
  const o = raw as Record<string, unknown>;
  const part = (k: string): Record<string, unknown> => (o[k] && typeof o[k] === 'object' ? (o[k] as Record<string, unknown>) : {});
  for (const id of [...COURSES.map((c) => c.id), 'daily'] as RoundId[]) {
    const r = normalizeGolfRound(part('rounds')[id]);
    if (r && r.id === id && !roundOver(r)) out.rounds[id] = r;
  }
  for (const c of COURSES) {
    const b = normalizeCard(part('best')[c.id], c.holes.map((h) => h.id));
    if (b) out.best[c.id] = b;
  }
  const day = part('daily').day;
  if (typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
    const b = normalizeCard(o.daily, newRound('daily', day).holes);
    if (b) out.daily = { ...b, day };
  }
  for (const h of HOLES) {
    const n = Math.floor(num(part('holes')[h.id]));
    if (n > 0) out.holes[h.id] = Math.min(limitOf(h), n);
  }
  out.aces = Math.floor(num(o.aces));
  if (o.last === 'daily' || COURSES.some((c) => c.id === o.last)) out.last = o.last as RoundId;
  return out;
}

/** A first shot read from a save, or null if it is not one. */
function opener(v: unknown): Opener | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const m = (o.mark && typeof o.mark === 'object' ? o.mark : {}) as Record<string, unknown>;
  const fin = [m.x, m.y, m.z, o.power, o.bend, o.strain];
  if (!CLUBS.includes(o.club as ClubId) || !fin.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  const [x, y, z, power, bend, strain] = fin as [number, number, number, number, number, number];
  const lim = (n: number, a: number, b: number): number => Math.max(a, Math.min(b, n));
  return { club: o.club as ClubId, mark: { x: lim(x, -20, 20), y: lim(y, 0, 20), z: lim(z, -20, 20) }, power: lim(power, 0, 1), bend: lim(bend, -1, 1), strain: lim(strain, 0, 1) };
}

export class GolfStore {
  data: GolfSave;
  private storage: StorageLike;
  /** Houses open on this page whatever the campaign has reached (a ?playtest session's). Never saved. */
  private readonly alsoOpen: ReadonlySet<string>;

  constructor(storage: StorageLike = pickStorage(), alsoOpen: readonly string[] = []) {
    this.storage = storage;
    this.alsoOpen = new Set(alsoOpen);
    let parsed: GolfSave | null = null;
    try {
      const text = storage.getItem(GOLF_SAVE_KEY);
      parsed = text ? normalizeGolfSave(JSON.parse(text)) : null;
    } catch {
      parsed = null;
    }
    this.data = parsed ?? defaultGolfSave();
    // A house opened only for this page is dropped as the one to go back to when the save is read
    // (it is past what the campaign reached): keep it, so a reload lands where the player was.
    try {
      const was = (JSON.parse(storage.getItem(GOLF_SAVE_KEY) ?? 'null') as { campaign?: { current?: unknown } } | null)?.campaign?.current;
      if (typeof was === 'string' && this.alsoOpen.has(was) && this.houseIndex(was) >= 0) this.data.campaign.current = was;
    } catch {
      // Nothing to keep.
    }
    this.clearLegacyHouses();
  }

  /** Older versions kept each house's damage under its own key: free that space. */
  private clearLegacyHouses(): void {
    for (const h of HOUSES) {
      try {
        this.storage.removeItem(legacyHouseKey(h.id));
      } catch {
        // Nothing to clear.
      }
    }
  }

  save(): void {
    try {
      this.storage.setItem(GOLF_SAVE_KEY, JSON.stringify(this.data));
    } catch {
      // Storage full or unavailable: progress stays in memory for this session.
    }
  }

  reset(): void {
    this.data = defaultGolfSave();
    this.save();
  }

  // ------------------------------------------------------------- courses

  /** The round of this kind under way, if any. Yesterday's daily is over. */
  golfRound(id: RoundId, day = todayKey()): GolfRound | undefined {
    const r = this.data.golf.rounds[id];
    return r && !roundOver(r) && (id !== 'daily' || r.day === day) ? r : undefined;
  }

  /** A fresh round on the first tee, in place of any under way. */
  teeOff(id: RoundId, day = todayKey()): GolfRound {
    const r = newRound(id, id === 'daily' ? day : '');
    this.data.golf.rounds[id] = r;
    this.data.golf.last = id;
    this.save();
    return r;
  }

  /**
   * What the front door offers: the round last played if it is still going, else the first course
   * with no card in the book yet, else the last one played.
   */
  golfNext(): RoundId {
    const last = this.data.golf.last;
    if (this.golfRound(last)) return last;
    const fresh = COURSES.find((c) => !this.data.golf.best[c.id]);
    return fresh?.id ?? (last === 'daily' ? 'street' : last);
  }

  golfDaily(day = todayKey()): CourseBest | null {
    const b = this.data.golf.daily;
    return b?.day === day ? b : null;
  }

  /** The best round on a course (or today's best daily). */
  golfBest(id: RoundId): CourseBest | null {
    return id === 'daily' ? this.golfDaily() : (this.data.golf.best[id] ?? null);
  }

  /** The house is down in this many strokes. Returns whether it beats what this hole has gone down in before, and that score (0: never). */
  holedOut(h: HoleDef, strokes: number): { best: boolean; before: number } {
    const g = this.data.golf;
    const before = g.holes[h.id] ?? 0;
    const best = !before || strokes < before;
    if (best) g.holes[h.id] = strokes;
    if (strokes === 1) g.aces++;
    this.save();
    return { best, before };
  }

  /** The hole goes on the round's card. When it was the last, the round leaves the save and its card is kept if it is the best: returns that. */
  cardGolf(r: GolfRound, strokes: number, up: boolean): { over: boolean; best: boolean; before: CourseBest | null } {
    cardHole(r, strokes, up);
    const over = roundOver(r);
    const before = r.id === 'daily' ? this.golfDaily(r.day) : (this.data.golf.best[r.id] ?? null);
    let best = false;
    if (over) {
      const card: CourseBest = { strokes: strokesOf(r), card: r.card.map((s) => s.strokes) };
      best = !before || card.strokes < before.strokes;
      if (best && r.id === 'daily') this.data.golf.daily = { ...card, day: r.day };
      else if (best) this.data.golf.best[r.id as CourseId] = card;
      delete this.data.golf.rounds[r.id];
    }
    this.save();
    return { over, best, before };
  }

  // ------------------------------------------------------------ campaign

  houseRec(id: string): HouseRecord {
    let r = this.data.campaign.houses[id];
    if (!r) this.data.campaign.houses[id] = r = emptyHouseRecord();
    return r;
  }

  houseIndex(id: string): number {
    return HOUSES.findIndex((h) => h.id === id);
  }

  houseOpen(id: string): boolean {
    const i = this.houseIndex(id);
    return i >= 0 && (i <= this.data.campaign.reached || this.alsoOpen.has(id));
  }

  get currentHouse(): HouseDef {
    return HOUSES.find((h) => h.id === this.data.campaign.current) ?? (HOUSES[0] as HouseDef);
  }

  /** Arriving at a house: it becomes the one the title screen goes back to. */
  enterHouse(h: HouseDef): void {
    this.data.campaign.current = h.id;
    this.save();
  }

  /** Stars earned across the street, out of 3 a house. */
  get streetStars(): number {
    return HOUSES.reduce((n, h) => n + (this.data.campaign.houses[h.id]?.stars ?? 0), 0);
  }

  /** Every house on the street has had its roof job done. */
  get streetDone(): boolean {
    return HOUSES.every((h) => this.data.campaign.houses[h.id]?.done);
  }

  /** The first house that still has a star in it, if any. */
  get nextForStars(): HouseDef | undefined {
    return HOUSES.find((h) => (this.data.campaign.houses[h.id]?.stars ?? 0) < 3);
  }

  // ---------------------------------------------------------- demolition

  demRec(id: string): DemolitionRecord {
    let r = this.data.demolition.houses[id];
    if (!r) this.data.demolition.houses[id] = r = emptyDemolitionRecord();
    return r;
  }

  demOpen(id: string): boolean {
    const i = this.houseIndex(id);
    return i >= 0 && i <= this.data.demolition.reached;
  }

  get demHouse(): HouseDef {
    return HOUSES.find((h) => h.id === this.data.demolition.current) ?? (HOUSES[0] as HouseDef);
  }

  /** Houses brought down in one, a club at a time: three on every house. */
  get aces(): number {
    return HOUSES.reduce((n, h) => n + (this.data.demolition.houses[h.id]?.aces.length ?? 0), 0);
  }

  /** Arriving at a house: it becomes the one the title goes back to. */
  demEnter(h: HouseDef): void {
    this.data.demolition.current = h.id;
    this.save();
  }

  /** A first shot has landed and the house has gone quiet: how far it got goes in the book. */
  demOpened(h: HouseDef, shot: Opener): void {
    const rec = this.demRec(h.id);
    rec.tries++;
    rec.openers = addOpener(rec.openers, shot);
    this.save();
  }

  demCoached(): void {
    if (this.data.demolition.coached >= COACHED_SHOTS) return;
    this.data.demolition.coached++;
    this.save();
  }

  /** The house is down: records it, and opens the next. Returns what was new about it. */
  demDown(h: HouseDef, shots: number, club: ClubId): { best: boolean; ace: boolean; next: HouseDef | undefined } {
    const rec = this.demRec(h.id);
    const best = !rec.best || shots < rec.best;
    if (best) rec.best = shots;
    const ace = shots === 1 && !rec.aces.includes(club);
    if (ace) rec.aces = CLUBS.filter((c) => c === club || rec.aces.includes(c));
    const i = this.houseIndex(h.id);
    this.data.demolition.reached = Math.max(this.data.demolition.reached, Math.min(HOUSES.length - 1, i + 1));
    this.save();
    return { best, ace, next: HOUSES[i + 1] };
  }

  // ------------------------------------------------------------ dynamite

  dynRec(id: string): DynamiteRecord {
    let r = this.data.dynamite.houses[id];
    if (!r) this.data.dynamite.houses[id] = r = emptyDynamiteRecord();
    return r;
  }

  dynOpen(id: string): boolean {
    const i = this.houseIndex(id);
    return i >= 0 && i <= this.data.dynamite.reached;
  }

  get dynHouse(): HouseDef {
    return HOUSES.find((h) => h.id === this.data.dynamite.current) ?? (HOUSES[0] as HouseDef);
  }

  /** Every house on the dynamite street has had its roof job done. */
  get dynDone(): boolean {
    return HOUSES.every((h) => this.data.dynamite.houses[h.id]?.done);
  }

  get dynNextForStars(): HouseDef | undefined {
    return HOUSES.find((h) => (this.data.dynamite.houses[h.id]?.stars ?? 0) < 3);
  }

  get dynStars(): number {
    return HOUSES.reduce((n, h) => n + (this.data.dynamite.houses[h.id]?.stars ?? 0), 0);
  }

  /** The round of this kind that is under way, if any. Yesterday's daily is over. */
  roundUnderWay(kind: RoundKind, day = todayKey()): StreetRound | undefined {
    const r = this.data.dynamite[kind];
    return r && !over(r) && (kind === 'street' || r.day === day) ? r : undefined;
  }

  /** A fresh round on the first tee, in place of any under way. */
  startRound(kind: RoundKind, day = todayKey(), seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0): StreetRound {
    const r = kind === 'daily' ? newDailyRound(day) : newStreetRound(seed);
    this.data.dynamite[kind] = r;
    this.save();
    return r;
  }

  /** The best daily result today, if any. */
  dailyBest(day = todayKey()): RoundBest | null {
    const b = this.data.dynamite.dailyBest;
    return b?.day === day ? b : null;
  }

  /** A round is over: it leaves the save, and its result is kept if it is the best. Returns true if it was. */
  endRound(r: StreetRound): boolean {
    const res = resultOf(r);
    const best = r.kind === 'daily' ? this.dailyBest(r.day) : (this.data.dynamite.best ?? null);
    const better = res.houses > 0 && beats(res, best);
    if (better && r.kind === 'daily') this.data.dynamite.dailyBest = { ...res, day: r.day };
    else if (better) this.data.dynamite.best = res;
    delete this.data.dynamite[r.kind];
    this.save();
    return better;
  }

  /**
   * An attempt starts on a house. Returns true if it is the first dynamite ever played. A daily
   * round visits houses the street has not opened, so it does not move where the player is.
   */
  dynStart(h: HouseDef, visiting = false): boolean {
    const first = this.data.dynamite.rounds === 0;
    if (!visiting) this.data.dynamite.current = h.id;
    this.data.dynamite.rounds++;
    this.save();
    return first;
  }

  /** A stick hit on the first house. */
  dynTaught(): void {
    if (this.data.dynamite.taught >= TAUGHT_HITS) return;
    this.data.dynamite.taught++;
    this.save();
  }

  /** The job done inside the budget: records it and opens the next house. Returns the next house, if any. */
  dynComplete(h: HouseDef, r: { used: number; stars: number; streak: number; chain: number }): HouseDef | undefined {
    const rec = this.dynRec(h.id);
    rec.done = true;
    if (!rec.bestIn || r.used < rec.bestIn) rec.bestIn = r.used;
    rec.stars = Math.max(rec.stars, r.stars);
    rec.bestStreak = Math.max(rec.bestStreak, r.streak);
    rec.bestChain = Math.max(rec.bestChain, r.chain);
    const i = this.houseIndex(h.id);
    this.data.dynamite.reached = Math.max(this.data.dynamite.reached, Math.min(HOUSES.length - 1, i + 1));
    this.save();
    return HOUSES[i + 1];
  }

  /** A failed round still keeps its best streak and chain. */
  dynFailed(h: HouseDef, r: { streak: number; chain: number }): void {
    const rec = this.dynRec(h.id);
    rec.bestStreak = Math.max(rec.bestStreak, r.streak);
    rec.bestChain = Math.max(rec.bestChain, r.chain);
    this.save();
  }

  /** The roof job is done: records the shots and opens the next house. Returns the next house, if any. */
  completeHouse(h: HouseDef, used = 0, stars = 0): HouseDef | undefined {
    const rec = this.houseRec(h.id);
    rec.done = true;
    const shots = used || rec.shots;
    if (shots && (!rec.bestIn || shots < rec.bestIn)) rec.bestIn = shots;
    rec.stars = Math.max(rec.stars ?? 0, stars);
    const i = this.houseIndex(h.id);
    this.data.campaign.reached = Math.max(this.data.campaign.reached, Math.min(HOUSES.length - 1, i + 1));
    this.save();
    return HOUSES[i + 1];
  }

  rec(level: LevelDef): LevelRecord {
    const bucket = level.mode === 'daily' ? this.data.daily : this.data.levels;
    const key = level.mode === 'daily' ? level.id.slice(6) : level.id;
    let r = bucket[key];
    if (!r) bucket[key] = r = emptyLevelRecord();
    return r;
  }

  peek(level: LevelDef): LevelRecord | undefined {
    return level.mode === 'daily' ? this.data.daily[level.id.slice(6)] : this.data.levels[level.id];
  }

  /** Records a finished attempt. Returns which personal bests it set. */
  finish(level: LevelDef, r: { complete: boolean; stars: number; score: number; shots: number }): { newScore: boolean; newStars: boolean; newShots: boolean; first: boolean } {
    const rec = this.rec(level);
    const first = r.complete && rec.completions === 0;
    const out = { newScore: false, newStars: false, newShots: false, first };
    if (r.complete) {
      rec.completions++;
      if (r.stars > rec.bestStars) {
        rec.bestStars = r.stars;
        out.newStars = true;
      }
      if (rec.bestShots === 0 || r.shots < rec.bestShots) {
        out.newShots = rec.bestShots !== 0;
        rec.bestShots = r.shots;
      }
    }
    if (r.score > rec.bestScore && (r.complete || level.mode === 'score')) {
      out.newScore = rec.bestScore > 0;
      rec.bestScore = r.score;
    }
    this.save();
    return out;
  }

  started(level: LevelDef): void {
    this.rec(level).attempts++;
    this.save();
  }

  completed(id: string): boolean {
    return (this.data.levels[id]?.completions ?? 0) > 0;
  }

  /** A campaign level opens when the one before it has been completed. */
  isOpen(level: LevelDef): boolean {
    if (level.mode === 'campaign') {
      const i = CAMPAIGN.findIndex((l) => l.id === level.id);
      return i <= 0 || this.completed((CAMPAIGN[i - 1] as LevelDef).id);
    }
    return modeOpen(this, level.mode);
  }

  get totalStars(): number {
    return CAMPAIGN.reduce((s, l) => s + (this.data.levels[l.id]?.bestStars ?? 0), 0);
  }

  get nextLevel(): LevelDef {
    return CAMPAIGN.find((l) => !this.completed(l.id)) ?? (CAMPAIGN[CAMPAIGN.length - 1] as LevelDef);
  }

  /** Balls the player has met in the campaign (for the sandbox). */
  unlockedBalls(): BallId[] {
    const out: BallId[] = ['standard'];
    for (const l of CAMPAIGN) {
      if (!this.isOpen(l)) break;
      for (const b of Object.keys(l.balls) as BallId[]) if (!out.includes(b)) out.push(b);
    }
    return out;
  }
}

/** Which modes are open, and what opens them. */
export const MODE_UNLOCK: Record<string, { after: string; label: string }> = {
  sandbox: { after: 'c2', label: 'Finish Mind the Gap to open the sandbox.' },
  score: { after: 'c3', label: 'Finish Window Shopping to open Score Attack.' },
  daily: { after: 'c4', label: 'Finish House Call to open the Daily Demo.' },
  precision: { after: 'c6', label: 'Finish Bank Shot to open the Precision challenges.' },
};

export function modeOpen(store: GolfStore, mode: string): boolean {
  const u = MODE_UNLOCK[mode];
  return !u || store.completed(u.after);
}

export function todayKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
