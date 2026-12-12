import { tankSpots, type YardSpec } from '../sim/house';
import type { RoundSetup } from '../sim/dynamite-round';
import { HOUSES, roofTotal, type HouseDef } from './houses';

/**
 * Dynamite Golf down the street: the same ten houses and the same roof job, with a throw budget in
 * place of a shot budget. Budgets and pars are tuned with the bots in scripts/golf/dynamite.tune.test.ts
 * (`pnpm dynamite`): a careful human clears the first house most of the time and the last one less
 * than half the time, and a bot that only ever breaks sticks at the top of the arc does clearly worse
 * than one that breaks them beside the walls.
 */
export interface DynamiteDef {
  /** Throws in the round. Out of throws short of the job is a fail and a retry on a new seed. */
  throws: number;
  /** Throws a good player needs: two stars at par, three under it. */
  par: number;
  /** Roof sections that have to come down. */
  roof: number;
  /** How close to its limit the house stands here (HouseSpec.strength). */
  strength: number;
  /** Gas bottles, outside the front corners where a low stick finds them: none, the left one, or both. */
  bottles: number;
}

export const DYNAMITE: Record<string, DynamiteDef> = {
  h1: { throws: 13, par: 6, roof: 6, strength: 0.35, bottles: 1 },
  h2: { throws: 11, par: 5, roof: 4, strength: 0.35, bottles: 2 },
  h3: { throws: 11, par: 5, roof: 6, strength: 0.6, bottles: 2 },
  h4: { throws: 11, par: 6, roof: 6, strength: 0.6, bottles: 2 },
  h5: { throws: 13, par: 7, roof: 8, strength: 0.5, bottles: 2 },
  h6: { throws: 12, par: 6, roof: 6, strength: 0.6, bottles: 2 },
  h7: { throws: 12, par: 6, roof: 6, strength: 0.67, bottles: 2 },
  h8: { throws: 12, par: 6, roof: 6, strength: 0.67, bottles: 2 },
  h9: { throws: 11, par: 6, roof: 6, strength: 0.67, bottles: 2 },
  h10: { throws: 11, par: 7, roof: 6, strength: 0.7, bottles: 2 },
};

export function dynamiteDef(h: HouseDef): DynamiteDef {
  return DYNAMITE[h.id] as DynamiteDef;
}

/** How far down the street a house is, 0..1: it sets how fast and how mixed the throws are. */
export function streetLevel(h: HouseDef): number {
  return Math.max(0, HOUSES.indexOf(h)) / (HOUSES.length - 1);
}

/** The job in words, as the card says it. */
export function dynamiteJob(h: HouseDef): string {
  const total = roofTotal(h);
  const need = dynamiteDef(h).roof;
  return need >= total ? `Drop all ${total} roof sections` : `Drop ${need} of ${total} roof sections`;
}

/** One star for the job inside the budget, two at par, three under it. */
export function dynamiteStars(h: HouseDef, used: number): number {
  const par = dynamiteDef(h).par;
  return used < par ? 3 : used === par ? 2 : 1;
}

/**
 * The yard for a dynamite round: the house's own garden, with the trees stood back beside the
 * house. Nothing soft is left between the tee and the stick plane, so a drive always flies true.
 */
export function dynamiteYard(h: HouseDef): YardSpec {
  return {
    decor: h.yard.decor,
    trees: [
      { x: -12.6, z: -6.5, s: 1 },
      { x: 12.9, z: -9, s: 0.9 },
    ],
  };
}

/** A round on a house, as data the round can run. */
export function dynamiteSetup(h: HouseDef, seed: number, firstEver = false, lead = 0): RoundSetup {
  const d = dynamiteDef(h);
  const corners = tankSpots(h.spec.width ?? 9, h.spec.storeys, 3).filter((_, i) => i !== 1).slice(0, env('BOT', d.bottles));
  return { spec: { ...h.spec, strength: env('STR', d.strength), tanks: corners }, yard: dynamiteYard(h), need: env('ALL', 0) ? roofTotal(h) : d.roof, throws: env('THROWS', 0) || d.throws, par: d.par, level: streetLevel(h), seed, firstEver, lead };
}

const env = (k: string, v: number): number => { const e = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[k]; return e ? Number(e) * (v || 1) : v; };
