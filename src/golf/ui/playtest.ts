/**
 * Playtest sessions. Both switches come from the page address and are off unless it carries them:
 *
 *   ?playtest     keeps a record of the session (each house started, each ask and what the caddie
 *                 said, each shot and what it brought down) and adds "Playtest summary" to the pause
 *                 menu, which shows the scores worked out from it (summarize) and the record itself
 *                 on screen. The record lives in this page's memory only: it is never written to
 *                 storage, never saved as a file and never sent anywhere, so closing or reloading
 *                 the page discards it. (It used to download as a file; on an iPhone Safari saves
 *                 downloads to iCloud Drive by default, which a playtest must not do.) It also
 *                 opens PLAYTEST_HOUSES, and the page plays on game progress of its own, kept by the
 *                 tab (see app.ts): the browser's saved game is never read or written.
 *   ?playtest=norecord  the same houses, but no record and no summary: for a participant who
 *                 declines having the record read.
 *   ?judge=plain  the judging caddie gives its verdict without the lean (which way to move), for
 *                 sessions that compare the two. The record notes which one a session played.
 */

/** The judge houses a playtest plays (6, 8 and 10), open under ?playtest from the start. */
export const PLAYTEST_HOUSES: readonly string[] = ['h6', 'h8', 'h10'];

export interface PlaytestFlags {
  /** PLAYTEST_HOUSES are open on this page. */
  houses: boolean;
  /** The session is recorded (and the pause menu shows the summary). */
  log: boolean;
  judge: 'lean' | 'plain';
}

export function playtestFlags(search: string): PlaytestFlags {
  const q = new URLSearchParams(search);
  const on = q.has('playtest');
  return { houses: on, log: on && q.get('playtest') !== 'norecord', judge: q.get('judge') === 'plain' ? 'plain' : 'lean' };
}

type Entry = { t: number; type: string } & Record<string, unknown>;

/** A point, to the centimetre. */
export const at = (p: { x: number; y: number; z: number }): [number, number, number] => [round(p.x), round(p.y), round(p.z)];
const round = (n: number): number => Math.round(n * 100) / 100;

export class PlaytestLog {
  readonly started = new Date().toISOString();
  readonly entries: Entry[] = [];
  private readonly t0 = performance.now();
  private readonly attempts = new Map<string, number>();

  constructor(readonly judge: PlaytestFlags['judge']) {}

  /** Adds an entry, stamped with the milliseconds since the session started. */
  add(type: string, data: Record<string, unknown>): void {
    this.entries.push({ t: Math.round(performance.now() - this.t0), type, ...data });
  }

  /** The next attempt at a house in this session (1 for the first). */
  attempt(house: string): number {
    const n = (this.attempts.get(house) ?? 0) + 1;
    this.attempts.set(house, n);
    return n;
  }

  json(): string {
    return JSON.stringify(
      {
        format: 'foreman-golf-playtest/2',
        started: this.started,
        shown: new Date().toISOString(),
        judge: this.judge,
        screen: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio },
        entries: this.entries,
      },
      null,
      1,
    );
  }
}

let shared: PlaytestLog | null | undefined;

/** The session's record, one for the whole page so it spans houses; null unless the address asks for one. */
export function playtestLog(): PlaytestLog | null {
  if (shared === undefined) {
    const f = playtestFlags(location.search);
    shared = f.log ? new PlaytestLog(f.judge) : null;
  }
  return shared;
}

// ------------------------------------------------------------ scoring, on the phone

type Vec = [number, number, number];
type Face = 'front' | 'back' | 'left' | 'right';
type LeanRec = { wall: Face | null; on: Face; across: -1 | 0 | 1; up: -1 | 0 | 1; corner?: 'left' | 'right' };

/** How far (m) the next aim has to move along each axis the lean named to count as following it. */
export const FOLLOW = 0.3;
const KEPT = /I would not change it\.$/;
/** Aims are kept to the centimetre, so 0.3 m can come out a hair short in floating point. */
const EPS = 1e-6;

/** What the player did after a verdict: re-aimed, changed only the pull, shot as lined up, asked again with nothing changed, or nothing more on that attempt. */
export type NextAction = 'R' | 'U' | 'S' | 'A' | 'none';

export interface HouseSummary {
  house: string;
  attempts: number;
  /** Judge answers whose words carried a lean (under ?judge=plain: would have). */
  leanAnswers: number;
  /** Of those, the ones that named no direction ("You are close."): not scored for following. */
  noDirection: number;
  /** Of those naming a direction, the ones with no aim after them on that attempt: behaviour only. */
  noNextAim: number;
  /** The actionability denominator: lean answers naming a direction and followed by another aim. */
  eligible: number;
  /** The numerator: the next aim moved FOLLOW or more the way it said along each axis named, or onto the named wall. */
  followed: number;
  /** Of the followed ones, those with a next reading, and of those, the ones with more roof or a shot it would keep. */
  followedRead: number;
  followedImproved: number;
  /** The same for every eligible answer, followed or not (the plain comparison). */
  eligibleRead: number;
  eligibleImproved: number;
  /** What came next after each lean answer. */
  next: Record<NextAction, number>;
  /** Median asks before each shot. */
  asksPerShot: number | null;
  shots: number;
  corner: CornerSummary[];
  /** Per attempt: cleared (null: left, or still going), shots used, roof sections down; open while the attempt is still going. */
  results: Array<{ attempt: number; cleared: boolean | null; shots: number; roof: number; open: boolean }>;
}

export interface CornerSummary {
  t: number;
  attempt: number;
  said: string;
  /** The next aim moved FOLLOW or more toward the corner (null: no next aim, or already at the corner). */
  toward: boolean | null;
  /** The next answer was at the corner (across 0), and whether it was still too high or low there. */
  reached: boolean | null;
  stillHigh: boolean;
  stillLow: boolean;
}

const moved = (lean: LeanRec, reach: boolean, from: Vec, to: Vec, face: Face | null): boolean => {
  if (lean.wall) return face === lean.wall;
  // Across: along x on the front and back (and toward a corner), along z on a side wall, where "further back" (1) is toward smaller z.
  const sideWall = !lean.corner && (lean.on === 'left' || lean.on === 'right');
  const da = sideWall ? -(to[2] - from[2]) : to[0] - from[0];
  if (lean.across && da * lean.across < FOLLOW - EPS) return false;
  if (reach && lean.up && (to[1] - from[1]) * lean.up < FOLLOW - EPS) return false;
  return true;
};

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * The scores the playtest reads off the record (docs/usability/judge-playtest), one house at a
 * time, so a facilitator can copy them onto the observation sheet without the record leaving the
 * page. Every lean answer is followed to the next aim on the same attempt: the next ask with an
 * aim, or the shot.
 */
export function summarize(entries: readonly Entry[]): HouseSummary[] {
  const houses = new Map<string, HouseSummary>();
  const of = (house: string): HouseSummary => {
    let s = houses.get(house);
    if (!s) houses.set(house, (s = { house, attempts: 0, leanAnswers: 0, noDirection: 0, noNextAim: 0, eligible: 0, followed: 0, followedRead: 0, followedImproved: 0, eligibleRead: 0, eligibleImproved: 0, next: { R: 0, U: 0, S: 0, A: 0, none: 0 }, asksPerShot: null, shots: 0, corner: [], results: [] }));
    return s;
  };
  const asks = new Map<string, number[]>();
  entries.forEach((e, i) => {
    const house = String(e.house ?? '');
    if (!house) return;
    const s = of(house);
    const attempt = Number(e.attempt);
    const sameAttempt = (x: Entry): boolean => x.house === e.house && x.attempt === e.attempt;
    // An attempt shows from its start, so one stopped by the time limit is there with its shots so far.
    const result = (): HouseSummary['results'][number] | undefined => s.results.find((r) => r.attempt === attempt);
    if (e.type === 'start') {
      s.attempts++;
      if (!result()) s.results.push({ attempt, cleared: null, shots: 0, roof: 0, open: true });
    }
    if (e.type === 'end' || e.type === 'leave') {
      const r = result();
      const done = { attempt, cleared: e.type === 'end' ? !!e.cleared : null, shots: Number(e.shots), roof: Number(e.roof), open: false };
      if (r) Object.assign(r, done);
      else s.results.push(done);
    }
    if (e.type === 'shot') {
      const r = result();
      if (r?.open) Object.assign(r, { shots: Number(e.shot), roof: Number((e.roof as number[] | undefined)?.[1] ?? r.roof) });
      s.shots++;
      asks.set(house, [...(asks.get(house) ?? []), Number(e.asks)]);
    }
    if (e.type !== 'answer' || !('leanSaid' in e)) return;
    const said = e.leanWould ?? e.leanSaid;
    const lean = e.lean as LeanRec | null;
    if (!said || !lean) return;
    s.leanAnswers++;
    const reach = e.reach !== false;
    const from = e.aim as Vec;
    // What came after it on this attempt: the next aim (an ask with one, or the shot) and the next reading.
    const rest = entries.slice(i + 1);
    const stop = rest.findIndex((x) => !sameAttempt(x) || x.type === 'end' || x.type === 'leave' || x.type === 'start');
    const after = stop < 0 ? rest : rest.slice(0, stop);
    const nextAim = after.find((x) => (x.type === 'ask' && x.aim) || x.type === 'shot');
    // The next reading is the caddie's word on that aim: an answer before the next shot.
    const shot = after.findIndex((x) => x.type === 'shot');
    const nextRead = (shot < 0 ? after : after.slice(0, shot)).find((x) => x.type === 'answer' && 'read' in x);
    const to = nextAim?.aim as Vec | undefined;
    s.next[!nextAim || !to ? 'none' : !same(to, from) ? 'R' : nextAim.pull !== e.pull ? 'U' : nextAim.type === 'shot' ? 'S' : 'A']++;
    const named = !!lean.wall || !!lean.across || (reach && !!lean.up);
    const ok = named && nextAim && to ? moved(lean, reach, from, to, (nextAim.face as Face | null) ?? null) : null;
    if (lean.corner) {
      const nl = nextRead?.lean as LeanRec | null | undefined;
      const at = !!nl && nl.corner === lean.corner && nl.across === 0;
      s.corner.push({ t: e.t, attempt, said: String(e.said), toward: to && lean.across ? (to[0] - from[0]) * lean.across >= FOLLOW - EPS : null, reached: nextRead ? at : null, stillHigh: at && nl!.up === -1, stillLow: at && nl!.up === 1 });
    }
    if (!named) return void s.noDirection++;
    if (!nextAim || !to) return void s.noNextAim++;
    s.eligible++;
    const roof = (x: Entry): number => (x.read as { roof: number } | null)?.roof ?? 0;
    const improved = !!nextRead && (roof(nextRead) > roof(e) || KEPT.test(String(nextRead.said)));
    if (nextRead) {
      s.eligibleRead++;
      if (improved) s.eligibleImproved++;
    }
    if (ok) {
      s.followed++;
      if (nextRead) {
        s.followedRead++;
        if (improved) s.followedImproved++;
      }
    }
  });
  for (const [house, list] of asks) {
    const v = [...list].sort((a, b) => a - b);
    const m = v.length >> 1;
    of(house).asksPerShot = !v.length ? null : v.length % 2 ? v[m]! : (v[m - 1]! + v[m]!) / 2;
  }
  return [...houses.values()];
}
