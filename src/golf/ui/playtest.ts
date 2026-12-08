/**
 * Playtest sessions. Both switches come from the page address and are off unless it carries them:
 *
 *   ?playtest     keeps a record of the session (each house started, each ask and what the caddie
 *                 said, each shot and what it brought down) and adds "Save playtest log" to the pause
 *                 menu, which downloads it as JSON. The record lives in this page's memory only: it
 *                 is never written to storage and never sent anywhere, so closing or reloading the
 *                 page discards it.
 *   ?judge=plain  the judging caddie gives its verdict without the lean (which way to move), for
 *                 sessions that compare the two. The record notes which one a session played.
 */

export interface PlaytestFlags {
  log: boolean;
  judge: 'lean' | 'plain';
}

export function playtestFlags(search: string): PlaytestFlags {
  const q = new URLSearchParams(search);
  return { log: q.has('playtest'), judge: q.get('judge') === 'plain' ? 'plain' : 'lean' };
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
        format: 'foreman-golf-playtest/1',
        started: this.started,
        saved: new Date().toISOString(),
        judge: this.judge,
        screen: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio },
        entries: this.entries,
      },
      null,
      1,
    );
  }

  /** Hands the record to the browser as a file download. Nothing leaves the device. */
  download(): void {
    const url = URL.createObjectURL(new Blob([this.json()], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `foreman-playtest-${this.started.replace(/[:.]/g, '-')}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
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
