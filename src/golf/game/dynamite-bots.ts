import { DYNAMITE_TUNING, stickAt, type SwingInput, type Throw } from '../sim/dynamite';
import { bagOf, holeOut, houseInPlay, roundSetup, toPar, type StreetRound } from './round';
import { DynamiteRound, type RoundSetup, type RoundStats } from '../sim/dynamite-round';
import { Rng } from '../sim/math';
import { PartState } from '../sim/parts';

/**
 * Players for Dynamite Golf, used by the tests and by `pnpm dynamite` to tune budgets and pars.
 * A bot plans once per toss: how far into the flight to swing, and with what input (a tap, or a
 * swipe's line and power). The runner swings for it at that moment.
 */
export interface Plan {
  /** Stick age at which to swing. */
  at: number;
  input: SwingInput;
}

export interface Bot {
  name: string;
  plan(round: DynamiteRound, rng: Rng): Plan | null;
}

/** The moment a perfect swing goes: the ball's flight before the stick reaches the zone. */
const perfectAt = (th: Throw): number => th.tStar - DYNAMITE_TUNING.swing.drive;

/**
 * Where a player who reads the house aims: the deepest weak point still standing, else the stretch
 * of the house with the most still standing in it. Returned as the swipe's world yaw from where
 * the stick will be met.
 */
function aimYaw(round: DynamiteRound, th: Throw): number {
  const at = stickAt(th, th.tStar);
  const w = round.world;
  const r = round.range;
  const spot = w.weak.filter((s) => s.alive && (w.parts[s.part] as { state: PartState }).state === PartState.Intact).sort((a, b) => b.depth - a.depth)[0];
  const toward = (x: number, z: number): number => Math.atan2(x - at.x, at.z - z) * (180 / Math.PI);
  if (spot) return toward(spot.x, spot.z);
  // Spread the work: a stretch just hit counts for less, so the next one goes somewhere new.
  const recent = aimed.get(round) ?? [];
  const best = round.fullest(recent);
  aimed.set(round, [best, ...recent].slice(0, 2));
  return toward(best, r.wallZ - r.depth * 0.5);
}

/** The last stretches of house each round's reader aimed at. */
const aimed = new WeakMap<DynamiteRound, number[]>();

function gauss(rng: Rng): number {
  return Math.sqrt(-2 * Math.log(Math.max(1e-9, rng.next()))) * Math.cos(2 * Math.PI * rng.next());
}

const inPlay = (round: DynamiteRound): Throw => (round.current[0] as { th: Throw }).th;

/** Swings on the perfect moment every time, at the deepest weak point, as hard as it goes. Lets duds go. */
export const perfectBot: Bot = {
  name: 'perfect',
  plan(round) {
    const th = inPlay(round);
    if (th.dud && !round.crate) return null;
    return { at: perfectAt(th), input: { yaw: aimYaw(round, th), power: 1 } };
  },
};

/** A tapper: taps on the perfect moment every time, so every hit goes straight at the house. */
export const tapBot: Bot = {
  name: 'tap',
  plan(round) {
    const th = inPlay(round);
    return th.dud && !round.crate ? null : { at: perfectAt(th), input: {} };
  },
};

/**
 * A careful human with a thumb: the same read as the perfect bot, played by hands. About 60 ms of
 * timing spread, a few degrees of line and a swipe that is usually hard but not always. Spots most
 * duds.
 */
export const humanBot: Bot = {
  name: 'human',
  plan(round, rng) {
    const th = inPlay(round);
    if (th.dud && !round.crate && rng.next() < 0.8) return null;
    return { at: perfectAt(th) + gauss(rng) * 0.06, input: { yaw: aimYaw(round, th) + gauss(rng) * 3, power: Math.min(1, Math.max(0.3, 0.82 + gauss(rng) * 0.14)) } };
  },
};

/** A first-timer tapping: twice the timing spread, never reads the house, swings at everything. */
export const sloppyBot: Bot = {
  name: 'sloppy',
  plan(round, rng) {
    return { at: perfectAt(inPlay(round)) + gauss(rng) * 0.11, input: {} };
  },
};

/** Swings at nothing: every throw goes by. */
export const neverBot: Bot = { name: 'never-hits', plan: () => null };

export interface Played {
  win: boolean;
  /** Throws used when the job was done (or the whole budget on a fail). */
  used: number;
  stats: RoundStats;
  fireworks: boolean;
  /** The crate was hit clean, and the combo the round ended on. */
  crate: boolean;
  combo: number;
  seconds: number;
}

/** Plays one round to its end. */
export function playRound(setup: RoundSetup, bot: Bot, botSeed = 1): Played {
  const round = new DynamiteRound(setup);
  const rng = new Rng(botSeed);
  let plan: Plan | null = null;
  let used = 0;
  let win = false;
  for (let guard = 0; guard < 120 * 300 && !round.over; guard++) {
    round.step();
    for (const e of round.drain().round) {
      if (e.t === 'throw') plan = bot.plan(round, rng);
      else if (e.t === 'job') used = round.thrown;
      else if (e.t === 'end') win = e.win;
    }
    const s = round.current[0];
    if (plan && s && round.canSwing && s.age >= plan.at) {
      round.swing(plan.input);
      plan = null;
    }
  }
  return { win, used: win ? used : round.thrown, stats: round.stats, fireworks: round.fireworks, crate: round.cleanCrate, combo: round.combo, seconds: round.world.time };
}

/** Plays a round of the street to its end: how many houses came down, and the score. */
export function playStreet(r: StreetRound, bot: Bot, botSeed = 1): { houses: number; toPar: number; lowest: number; seconds: number } {
  let seconds = 0;
  let lowest = bagOf(r);
  for (let i = 0; houseInPlay(r); i++) {
    const p = playRound(roundSetup(r), bot, botSeed * 131 + i);
    seconds += p.seconds;
    if (!p.win) {
      r.bust = true;
      break;
    }
    holeOut(r, p.used, p.crate, p.combo);
    lowest = Math.min(lowest, bagOf(r));
  }
  return { houses: r.card.length, toPar: toPar(r), lowest, seconds };
}
