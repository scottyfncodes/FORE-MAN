import PAR from './golf-par.json';
import GOLDEN from './golf-forecast-golden.json';
import { describe, expect, test } from 'vitest';
import { goldenWorld, projectionHash } from './golf-forecast-golden';
import { PartState } from '../src/golf/sim/parts';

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

describe('forecast in steps, remembered, in two tiers', () => {
  const fresh = (id: string) => goldenWorld(id, 0, []).session.world;
  const patchOf = (id: string) => (GOLDEN as Record<string, Array<{ ids: number[] }>>)[`${id}/0`]!.find((g) => g.ids.length > 3)!.ids;

  test('forecastSteps gives forecast, and the house is untouched between steps', () => {
    for (const id of ['h3', 'h9']) {
      const w = fresh(id);
      const ids = patchOf(id);
      const states = w.parts.map((p) => p.state);
      const job = w.forecastSteps(ids);
      let steps = 0;
      let r = job.next();
      while (!r.done) {
        steps++;
        expect(w.parts.map((p) => p.state)).toEqual(states);
        r = job.next();
      }
      expect(steps).toBeGreaterThan(1);
      expect(projectionHash(r.value)).toBe(projectionHash(fresh(id).forecast(ids)));
    }
  });

  test('a house that changes mid-way is forecast again as it now stands', () => {
    const w = fresh('h3');
    const ids = patchOf('h3');
    const job = w.forecastSteps(ids);
    job.next();
    const p = w.parts.find((q) => q.house && q.kind === 'brick' && Number.isFinite(q.hp) && !ids.includes(q.id))!;
    p.hp *= 0.5;
    let r = job.next();
    while (!r.done) r = job.next();
    const ref = fresh('h3');
    ref.parts[p.id]!.hp *= 0.5;
    expect(projectionHash(r.value)).toBe(projectionHash(ref.forecast(ids)));
  });

  test('remembered until the house changes', () => {
    const w = fresh('h4');
    const ids = patchOf('h4');
    const a = w.forecast(ids);
    expect(w.forecast(ids)).toBe(a);
    expect(w.cachedForecast(ids)).toBe(a);
    w.parts.find((q) => q.house && Number.isFinite(q.hp))!.hp -= 0.01;
    expect(w.cachedForecast(ids)).toBeUndefined();
  });

  test('what goes from the structure alone is exactly the no-gas projection; the rest is the gas chain', () => {
    for (const id of ['h1', 'h3', 'h7', 'h10']) {
      const w = fresh(id);
      for (const g of (GOLDEN as Record<string, Array<{ ids: number[] }>>)[`${id}/0`]!.slice(0, 8)) {
        const f = w.forecast(g.ids);
        const chained = new Set(f.chained);
        expect(f.parts.filter((i) => !chained.has(i))).toEqual(w.projectLoss(g.ids, 12).parts);
        expect(f.chained.every((i) => f.parts.includes(i))).toBe(true);
        expect(f.roofChained).toBeLessThanOrEqual(f.roof);
      }
    }
  });

  test('two houses with the same standing count and the same total hp never share a forecast', () => {
    // The fingerprint used to be (standing parts, sum of their hp). Move the same damage from one
    // block to another and both stay put, while what a blast can take, and so the forecast, does not.
    const w = fresh('h3');
    const ids = patchOf('h3');
    const base = projectionHash(w.forecast(ids));
    const weak = (q: { hp: number }, fn: () => void): string => {
      const h = q.hp;
      q.hp = 0.25;
      fn();
      const got = projectionHash(w.forecast(ids));
      q.hp = h;
      return got;
    };
    const f0 = w.forecast(ids);
    const blocks = w.parts.filter((q) => Number.isFinite(q.hp) && !ids.includes(q.id) && !f0.parts.includes(q.id));
    const x = blocks.find((q) => weak(q, () => {}) !== base)!;
    const y = blocks.find((q) => q !== x && q.hp === x.hp && weak(q, () => {}) === base)!;
    expect(x && y).toBeTruthy();
    const old = (): string => {
      let n = 0;
      let hp = 0;
      for (const p of w.parts) if (p.state === PartState.Intact) { n++; if (Number.isFinite(p.hp)) hp += p.hp; }
      return `${n}/${hp}`;
    };
    const h = x.hp;
    x.hp = 0.25;
    const a = w.forecast(ids);
    const oldA = old();
    const revA = w.structureRevision();
    x.hp = h;
    y.hp = 0.25;
    // The old fingerprint cannot tell the two apart; the forecasts differ.
    expect(old()).toBe(oldA);
    expect(w.structureRevision()).not.toBe(revA);
    expect(w.cachedForecast(ids)).toBeUndefined();
    const b = w.forecast(ids);
    expect(projectionHash(b)).not.toBe(projectionHash(a));
    const ref = fresh('h3');
    ref.parts[y.id]!.hp = 0.25;
    expect(projectionHash(b)).toBe(projectionHash(ref.forecast(ids)));
  });

  test('the fingerprint moves for a part that stops standing and for any hp change, and not otherwise', () => {
    const w = fresh('h4');
    const r0 = w.structureRevision();
    expect(w.structureRevision()).toBe(r0);
    const p = w.parts.find((q) => q.house && Number.isFinite(q.hp))!;
    p.hp -= 1e-9;
    const r1 = w.structureRevision();
    expect(r1).not.toBe(r0);
    p.state = PartState.Rubble;
    const r2 = w.structureRevision();
    expect(r2).not.toBe(r1);
    // Gone and rubble read the same to a forecast: neither stands.
    p.state = PartState.Gone;
    expect(w.structureRevision()).toBe(r2);
  });
});
