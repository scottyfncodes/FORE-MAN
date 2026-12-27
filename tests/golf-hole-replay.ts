import { holeLevel, type HoleDef } from '../src/golf/game/holes';
import { Session } from '../src/golf/sim/session';
import type { Shot } from '../src/golf/sim/world';

/** A hole as a round plays it, for the tests and for the golfers who set par (scripts/golf/golfers.ts). No limit: they play until it is down. */
export const newHole = (h: HoleDef): Session => new Session({ ...holeLevel(h), shots: 99 }, 7, { fastResolve: true });
/** Runs until the next stroke can be played and everything has stopped, as a player waiting for the dust does. */
export const settle = (s: Session): void => {
  for (let i = 0; i < 4000 && (s.phase !== 'aim' || !s.world.settled); i++) s.step();
};

/** Plays recorded shots as a round would: strokes taken, and whether the house went. */
export function replay(h: HoleDef, shots: Shot[]): { strokes: number; down: boolean } {
  const s = newHole(h);
  for (const shot of shots) {
    if (s.completed) break;
    s.fire(shot);
    settle(s);
  }
  return { strokes: s.shotsUsed, down: s.completed };
}
