import { clamp } from './math';

/**
 * The strike: how well the ball was hit, from when the player let go against
 * the beat on the power ring (game/tempo.ts). Pure numbers, deterministic:
 * the same release timing always gives the same flight.
 *
 * `strike` on a Shot is the timing error as a share of half a beat: 0 is dead
 * on the beat, -1 half a beat early, +1 half a beat late. A release inside the
 * sweet-spot band (|strike| <= STRIKE.pure) is PURE: the ball flies to the spot
 * and hits a little harder. Outside it the miss grows with the error: let go
 * early and the face is shut, the ball hooks left; late and it is open, the
 * ball slices right. It also comes off lower and a little slower.
 *
 * A shot with no strike at all (scripted shots in the tests and challenge
 * solutions) is a plain hit: straight, no bonus.
 */

export const STRIKE = {
  /** The sweet-spot band, as a share of half a beat either side of it. */
  pure: 0.14,
  /** Damage multiplier for a pure strike: the punch bonus. */
  punch: 1.15,
  /** Sideways acceleration (m/s²) of the worst miss, until the ball first touches something. */
  curve: 12,
  /** How the curve grows with the miss (1 = in step with it, more = slight misses stay tighter). */
  curveExp: 1.1,
  /** Launch angle lost (degrees) at the worst miss: a mishit comes off low. */
  pitchLoss: 3.5,
  /** Ball speed lost at the worst miss. */
  speedLoss: 0.1,
  /** Start line off by this much (degrees) at the worst miss, the same way it curves. */
  startLine: 1.2,
};

export type StrikeKind = 'plain' | 'pure' | 'early' | 'late';

export interface StrikeEffect {
  kind: StrikeKind;
  /** 0 (pure or plain) .. 1 (the worst miss). */
  miss: number;
  /** -1 hook (left), 1 slice (right), 0 straight. */
  side: -1 | 0 | 1;
  /** Degrees added to the launch yaw and pitch. */
  yaw: number;
  pitch: number;
  /** Launch speed multiplier. */
  speed: number;
  /** Sideways acceleration (m/s², positive to the right of the flight) until the first contact. */
  curve: number;
  /** Damage multiplier. */
  damage: number;
}

const PLAIN: StrikeEffect = { kind: 'plain', miss: 0, side: 0, yaw: 0, pitch: 0, speed: 1, curve: 0, damage: 1 };

/** True when a strike lands in the sweet-spot band. A plain (scripted) shot is not pure. */
export function isPure(strike: number | undefined): boolean {
  return strike !== undefined && Math.abs(strike) <= STRIKE.pure;
}

/** How far outside the band a strike is: 0 inside it, 1 at half a beat off. */
export function missOf(strike: number | undefined): number {
  if (strike === undefined) return 0;
  return clamp((Math.abs(strike) - STRIKE.pure) / (1 - STRIKE.pure), 0, 1);
}

/** What a strike does to the ball. */
export function strikeEffect(strike: number | undefined): StrikeEffect {
  if (strike === undefined || !Number.isFinite(strike)) return PLAIN;
  if (isPure(strike)) return { ...PLAIN, kind: 'pure', damage: STRIKE.punch };
  const m = missOf(strike);
  const side = strike < 0 ? -1 : 1;
  return {
    kind: side < 0 ? 'early' : 'late',
    miss: m,
    side,
    yaw: side * STRIKE.startLine * m,
    pitch: -STRIKE.pitchLoss * m,
    speed: 1 - STRIKE.speedLoss * m,
    curve: side * STRIKE.curve * Math.pow(m, STRIKE.curveExp),
    damage: 1,
  };
}
