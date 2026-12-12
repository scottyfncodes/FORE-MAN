import { STICK_REACH_M, apexOf, crossingTime, driveTime, stickAt, type Throw } from '../sim/dynamite';
import { DynamiteRound, type RoundSetup, type RoundStats } from '../sim/dynamite-round';
import { Rng } from '../sim/math';
import { PartState } from '../sim/parts';

/**
 * Players for Dynamite Golf, used by the tests and by `pnpm dynamite` to tune budgets and pars.
 * A bot plans once per throw: when the stick should be met (seconds into its flight), where on the
 * plane that is, and how hard. The runner swings for it at the right moment.
 */
export interface Plan {
  /** Stick age at which the ball should arrive. */
  meet: number;
  x: number;
  y: number;
  power: number;
  /** Timing error added to the release (s). */
  late?: number;
}

export interface Bot {
  name: string;
  plan(round: DynamiteRound, rng: Rng): Plan | null;
}

/** Quickest a player gets a swing away after the stick leaves the arm (s). */
const REACT = 0.3;

function at(th: Throw, meet: number, power: number): Plan {
  const p = stickAt(th, meet);
  return { meet, x: p.x, y: p.y, power };
}

/** A double is met where the two cross, between them. */
function crossing(round: DynamiteRound, power: number): Plan | null {
  if (!round.double || round.current.length < 2) return null;
  const a = (round.current[0] as { th: Throw }).th;
  const b = (round.current[1] as { th: Throw }).th;
  const t = crossingTime(a);
  const pa = stickAt(a, t);
  const pb = stickAt(b, t);
  return { meet: t, x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2, power };
}

/**
 * Where a stick does the most: the point of its flight with the most standing wall, column and
 * floor inside the blast, counted the way the blast falls off (hard close in, nothing at the edge,
 * and less into the depth of the house than across its face). A gas bottle in reach counts for a
 * lot. As the house comes apart the answer moves to what is still holding the roof up.
 */
function besideTheWalls(round: DynamiteRound, th: Throw, power: number): Plan {
  const w = round.world;
  const z = round.range.planeZ;
  const R = STICK_REACH_M * 1.1;
  const top = w.info.wallTop + 0.4;
  const bearing = w.parts.filter((p) => p.house && p.state === PartState.Intact && p.kind !== 'glass' && p.kind !== 'foundation' && p.y < top);
  const first = REACT + driveTime(power);
  let best = -1;
  let score = 0;
  for (let t = first; t < th.end - 0.04; t += 1 / 30) {
    const p = stickAt(th, t);
    if (p.y < 0.55) continue;
    let s = 0;
    for (const q of bearing) {
      const d = Math.hypot(q.x - p.x, q.y - p.y, (q.z - z) * 0.45);
      if (d >= R) continue;
      const f = 1 - d / R;
      s += f * f * (q.volatile ? 40 : 1);
    }
    if (s > score) {
      score = s;
      best = t;
    }
  }
  if (best >= 0) return at(th, best, power);
  // Nothing left in reach anywhere on the arc: as low as it gets.
  let low = Infinity;
  for (let t = first; t < th.end - 0.04; t += 1 / 30) {
    const p = stickAt(th, t);
    if (p.y >= 0.55 && p.y < low) {
      low = p.y;
      best = t;
    }
  }
  return at(th, best < 0 ? Math.min(th.end - 0.1, first) : best, power);
}

/** Meets every stick exactly, where it does the most, at full power. */
export const perfectBot: Bot = {
  name: 'perfect',
  plan(round) {
    if (round.crate) return at((round.current[0] as { th: Throw }).th, apexOf((round.current[0] as { th: Throw }).th).t, 1);
    return crossing(round, 1) ?? besideTheWalls(round, (round.current[0] as { th: Throw }).th, 1);
  },
};

/** Meets every stick exactly, wherever it is easiest: the proof that every throw can be hit. */
export const exactBot: Bot = {
  name: 'exact',
  plan(round) {
    const th = (round.current[0] as { th: Throw }).th;
    return crossing(round, 1) ?? at(th, Math.max(REACT + driveTime(1), apexOf(th).t), 1);
  },
};

/** The same read as the perfect bot, played by hands: 60 ms of timing error and a small aim error. Every swing is a full one, as it is for the player. */
export const humanBot: Bot = {
  name: 'human',
  plan(round, rng) {
    const power = 1;
    const th = (round.current[0] as { th: Throw }).th;
    const p = round.crate ? at(th, apexOf(th).t, power) : (crossing(round, power) ?? besideTheWalls(round, th, power));
    return { ...p, x: p.x + gauss(rng) * 0.2, y: p.y + gauss(rng) * 0.2, late: gauss(rng) * 0.06 };
  },
};

/** Only ever breaks a stick at the top of its arc: the easy shot, exact every time. */
export const apexBot: Bot = {
  name: 'apex-only',
  plan(round) {
    const th = (round.current[0] as { th: Throw }).th;
    return at(th, Math.max(REACT + driveTime(1), apexOf(th).t), 1);
  },
};

/** Swings at nothing: every throw is a dud. */
export const neverBot: Bot = { name: 'never-hits', plan: () => null };

function gauss(rng: Rng): number {
  return Math.sqrt(-2 * Math.log(Math.max(1e-9, rng.next()))) * Math.cos(2 * Math.PI * rng.next());
}

export interface Played {
  win: boolean;
  /** Throws used when the job was done (or the whole budget on a fail). */
  used: number;
  stats: RoundStats;
  fireworks: boolean;
  seconds: number;
}

/** Plays one round to its end. */
export function playRound(setup: RoundSetup, bot: Bot, botSeed = 1): Played {
  const round = new DynamiteRound(setup);
  const rng = new Rng(botSeed);
  let plan: Plan | null = null;
  let used = 0;
  let win = false;
  for (let guard = 0; guard < 120 * 240 && !round.over; guard++) {
    round.step();
    for (const e of round.drain().round) {
      if (e.t === 'throw') plan = bot.plan(round, rng);
      else if (e.t === 'job') used = round.thrown;
      else if (e.t === 'end') win = e.win;
    }
    const s = round.current[0];
    if (plan && s && round.canSwing && s.age >= plan.meet - driveTime(plan.power) + (plan.late ?? 0)) {
      round.swing(plan.x, plan.y, plan.power);
      plan = null;
    }
  }
  return { win, used: win ? used : round.thrown, stats: round.stats, fireworks: round.fireworks, seconds: round.world.time };
}
