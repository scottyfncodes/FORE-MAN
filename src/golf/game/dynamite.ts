import { FOUNDATION_TOP, tankSpots, type YardSpec } from '../sim/house';
import type { RoundSetup } from '../sim/dynamite-round';
import { HOUSES, type HouseDef } from './houses';

/**
 * Dynamite Golf down the street: the same ten houses, each with a share of the house to bring down
 * and a throw budget. Budgets, pars and targets are tuned with the bots in
 * scripts/golf/dynamite.tune.test.ts (`pnpm dynamite`): a careful human who flicks at the weak
 * points clears nearly every round, with stars as the challenge, and a perfect player clears every
 * house under par.
 */
export interface DynamiteDef {
  /** Throws in the round. Out of throws short of the job is a fail and a retry on a new seed. */
  throws: number;
  /** Throws a good player needs: two stars at par, three under it. */
  par: number;
  /** Share of the house (by weight) to bring down, 0..1. */
  target: number;
  /** How close to its limit the house stands here (HouseSpec.strength). */
  strength: number;
  /** Gas bottles outside the front corners, for chains: none, the left one, or both. */
  bottles: number;
  /** Weak points the house shows: a cracked lintel, a deep gas tank, a deep support beam. */
  weak: number;
}

export const DYNAMITE: Record<string, DynamiteDef> = {
  h1: { throws: 8, par: 3, target: 0.56, strength: 0.35, bottles: 1, weak: 2 },
  h2: { throws: 7, par: 3, target: 0.62, strength: 0.35, bottles: 2, weak: 2 },
  h3: { throws: 7, par: 4, target: 0.62, strength: 0.6, bottles: 2, weak: 2 },
  h4: { throws: 7, par: 4, target: 0.66, strength: 0.6, bottles: 2, weak: 3 },
  h5: { throws: 7, par: 4, target: 0.62, strength: 0.5, bottles: 2, weak: 3 },
  h6: { throws: 6, par: 4, target: 0.57, strength: 0.6, bottles: 2, weak: 3 },
  h7: { throws: 7, par: 5, target: 0.54, strength: 0.67, bottles: 2, weak: 3 },
  h8: { throws: 8, par: 6, target: 0.54, strength: 0.67, bottles: 2, weak: 3 },
  h9: { throws: 7, par: 5, target: 0.52, strength: 0.67, bottles: 2, weak: 3 },
  h10: { throws: 7, par: 6, target: 0.44, strength: 0.7, bottles: 2, weak: 3 },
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
  return `Demolish ${Math.round(dynamiteDef(h).target * 100)}%`;
}

/** One star for the job inside the budget, two at par, three under it. */
export function dynamiteStars(h: HouseDef, used: number): number {
  const par = dynamiteDef(h).par;
  return used < par ? 3 : used === par ? 2 : 1;
}

/**
 * The yard for a dynamite round: the house's own garden, with the trees stood back beside the
 * house. Nothing soft is left between the tee and the house, so a drive always flies true.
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
export function dynamiteSetup(h: HouseDef, seed: number, opts: { firstEver?: boolean; lead?: number } = {}): RoundSetup {
  const d = dynamiteDef(h);
  const W = h.spec.width ?? 9;
  const corners = tankSpots(W, h.spec.storeys, 3).filter((_, i) => i !== 1).slice(0, d.bottles);
  // The deep tank: on the ground floor, more than half way back, off to one side.
  const ix = HOUSES.indexOf(h);
  const deep = { x: (ix % 2 ? -1 : 1) * Math.min(2.4, W / 2 - 1.6), z: -(h.spec.depth ?? 6) * 0.62, y: FOUNDATION_TOP };
  return { spec: { ...h.spec, strength: d.strength, tanks: [...corners, deep] }, yard: dynamiteYard(h), target: d.target, throws: d.throws, par: d.par, level: streetLevel(h), seed, weak: d.weak, ...opts };
}
