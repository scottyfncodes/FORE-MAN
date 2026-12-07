import PAR from './golf-par.json';
import GOLDEN from './golf-forecast-golden.json';
import { describe, expect, test } from 'vitest';
import { goldenWorld, projectionHash } from './golf-forecast-golden';

// The forecast Inspect and the caddie share must not move when its code is made faster: every
// answer here was recorded from the implementation the fidelity numbers were measured on.
const golden = GOLDEN as Record<string, Array<{ ids: number[]; hash: string }>>;

describe('forecast golden', () => {
  for (const key of Object.keys(golden)) {
    test(key, () => {
      const [id, shots] = key.split('/') as [string, string];
      const w = goldenWorld(id, Number(shots), (PAR as Record<string, number[][]>)[id] ?? []).session.world;
      const got = golden[key]!.map((g) => projectionHash(w.forecast(g.ids)));
      expect(got).toEqual(golden[key]!.map((g) => g.hash));
    });
  }
});
