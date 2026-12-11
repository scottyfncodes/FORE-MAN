import { HOUSES, houseLevel } from '../src/golf/game/houses';
import { shotAt } from '../src/golf/game/solve';
import { Session } from '../src/golf/sim/session';
import type { Projection } from '../src/golf/sim/world';

/** The house the forecast golden is recorded on: fresh, or after the first `shots` par shots (struck pure, as recorded). */
export function goldenWorld(id: string, shots: number, par: number[][]): { session: Session } {
  const h = HOUSES.find((q) => q.id === id)!;
  const s = new Session(houseLevel(h), 7, { fastResolve: true });
  for (const [x, y, z] of par.slice(0, shots)) {
    s.fire(shotAt(s.world, 'standard', { x: x!, y: y!, z: z! }, 1, s.mods(), 0).shot);
    for (let i = 0; i < 8000 && s.phase !== 'aim'; i++) s.step();
  }
  return { session: s };
}

/** Everything a forecast says, in its own order, as one string (weight to the last bit). */
export function projectionHash(f: Projection): string {
  let x = 2166136261;
  for (const id of f.parts) x = Math.imul(x ^ id, 16777619) >>> 0;
  return `${f.count}/${f.roof}/${f.roofSupport}/${f.weight}/${f.parts.length}/${x.toString(16)}`;
}
