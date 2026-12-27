import { Rng } from '../../src/golf/sim/math';
import type { Part } from '../../src/golf/sim/parts';
import { World } from '../../src/golf/sim/world';

/**
 * A copy of a house at rest, to try shots on without playing the hole again from the first tee.
 * What never changes once the house is built (the layout, the grid, what rests on what) is shared;
 * everything a shot can change is copied. Only for the bots: the game never clones a world.
 */
export function cloneWorld(w: World): World {
  const src = w as unknown as Record<string, unknown>;
  const c = Object.assign(Object.create(World.prototype) as Record<string, unknown>, src);
  c.parts = w.parts.map((p): Part => ({ ...p }));
  for (const [k, v] of Object.entries(src)) {
    if (k === 'parts' || k === 'grid' || k === 'info') continue;
    if (v instanceof Map) c[k] = new Map([...v].map(([a, b]) => [a, Array.isArray(b) ? [...b] : b]));
    else if (v instanceof Set) c[k] = new Set(v);
    else if (v instanceof Float32Array || v instanceof Float64Array || v instanceof Uint32Array || v instanceof Int32Array || v instanceof Uint8Array) c[k] = v.slice();
    else if (Array.isArray(v)) c[k] = [...v];
  }
  const debris = w.debris.map((d) => ({ ...d }));
  c.debris = debris;
  c.debrisIndex = new Map(debris.map((d) => [d.part, d]));
  c.balls = [];
  c.events = [];
  c.lastBlast = { ...(src.lastBlast as object) };
  c.wind = { ...w.wind };
  const rng = new Rng(1);
  Object.assign(rng, w.rng);
  c.rng = rng;
  return c as unknown as World;
}
