import type { ClubId, Swing } from '../sim/shot';
import type { AttemptSetup } from '../sim/attempt';
import type { Zone } from '../sim/house';
import { oldPatch, reinforced } from '../sim/levels';
import { dynamiteSetup } from './dynamite';
import type { HouseDef } from './houses';

/**
 * The placed game: the same ten houses, and the job is all of it. Nothing is timed and nothing is
 * random, so a house is a puzzle with a perfect shot in it somewhere, and every shot that is not
 * the perfect one says something about where that is.
 *
 * `hold` is how far past its everyday load the worst leg of a storey can be pushed before it goes
 * (sim/stability.ts). With `strength` it sets how rare the one-shot is. The numbers were set by bot:
 * a random sensible first shot takes a house down about one time in a hundred, random play needs five
 * or six, and going for the most pressed legs each time comes out around par.
 */
export interface DemolitionDef {
  par: number;
  hold: number;
  strength: number;
  /** Brickwork of its own on top of the house's: where new brick stops a shot, and where old brick asks for one. */
  zones?: Zone[];
  /** The clubs it is known to come down in one with: each has a shot on file that does it (tests/demolition-ones.json). */
  ones: ClubId[];
  /** Said on the tee. What to look at, never the answer. */
  tee: string;
}

/** New brick on a ground-floor corner, front and side. */
const corner = (side: -1 | 1, W: number): Zone[] => [reinforced('front', side < 0 ? -W / 2 : W / 2 - 1.2, side < 0 ? -W / 2 + 1.2 : W / 2, 0.6, 3.3), reinforced(side < 0 ? 'left' : 'right', -1.2, 0, 0.6, 3.3)];
/** New brick round a ground-floor corner and all the way back along that side. */
const propped = (side: -1 | 1, W: number, D: number, y1 = 3.3): Zone[] => [reinforced('front', side < 0 ? -W / 2 : W / 2 - 1.2, side < 0 ? -W / 2 + 1.2 : W / 2, 0.6, y1), reinforced(side < 0 ? 'left' : 'right', -D, 0, 0.6, y1)];

export const DEMOLITION: Record<string, DemolitionDef> = {
  h1: { par: 3, hold: 2.8, strength: 0.6, ones: ['blast', 'drill', 'sweep'], tee: 'Take the legs from one side and the rest comes with them.' },
  h2: { par: 4, hold: 2.6, strength: 0.6, ones: ['blast', 'drill'], zones: corner(-1, 9), tee: 'Grey brick is new brick. Leave that corner be.' },
  h3: { par: 4, hold: 2.35, strength: 0.8, ones: ['blast'], zones: [...corner(-1, 9), ...corner(1, 9)], tee: 'Both corners are new brick. The middle is not.' },
  h4: { par: 4, hold: 2.5, strength: 0.8, ones: ['blast', 'drill'], zones: [reinforced('front', -4.5, -1.2, 0.6, 3.3)], tee: 'New brick on the left. Work with what is on the right.' },
  h5: { par: 4, hold: 2.6, strength: 0.8, ones: ['blast', 'drill'], zones: [reinforced('front', -1.8, 1.8, 0.6, 3.3)], tee: 'A chain will not get past that middle.' },
  h6: { par: 4, hold: 2.4, strength: 0.85, ones: ['blast', 'drill'], zones: [...propped(1, 10.8, 7.2), oldPatch('left', -7.2, 0, 0.6, 3.3)], tee: 'Deep house. One side is older than the other.' },
  h7: { par: 3, hold: 2.5, strength: 0.9, ones: ['blast', 'drill', 'sweep'], zones: [reinforced('front', -5.4, 5.4, 0.6, 1.5)], tee: 'New brick along the bottom. Go in over it.' },
  h8: { par: 4, hold: 2.1, strength: 0.9, ones: ['blast', 'drill', 'sweep'], zones: propped(1, 12.6, 7.2), tee: 'Three storeys of weight. Send it left.' },
  h9: { par: 4, hold: 2.1, strength: 0.9, ones: ['blast', 'drill', 'sweep'], zones: [reinforced('front', -2.4, 2.4, 0.6, 3.3)], tee: 'The corners are the old part.' },
  h10: { par: 4, hold: 1.9, strength: 0.9, ones: ['blast', 'drill', 'sweep'], tee: 'Everything here leans on something else.' },
};

export const demolitionDef = (h: HouseDef): DemolitionDef => DEMOLITION[h.id] as DemolitionDef;

export function demolitionSetup(h: HouseDef): AttemptSetup {
  const d = demolitionDef(h);
  const base = dynamiteSetup(h, 1);
  return { spec: { ...base.spec, strength: d.strength, zones: [...(base.spec.zones ?? []), ...(d.zones ?? [])] }, yard: base.yard, par: d.par, hold: d.hold, seed: 1 };
}

/** One star for the house down, two at par, three under it. */
export const demolitionStars = (h: HouseDef, shots: number): number => (shots < demolitionDef(h).par ? 3 : shots === demolitionDef(h).par ? 2 : 1);

/** A first shot at a house that was still standing, and how much of what it takes that was (1 = down in one). */
export interface Opener extends Swing {
  strain: number;
}
/** How many first shots a house remembers. */
export const OPENERS = 5;

/** The book of first shots, best first, with this one in it. Two of the same club on much the same spot are one entry: the better. */
export function addOpener(book: readonly Opener[], shot: Opener): Opener[] {
  const near = (o: Opener): boolean => o.club === shot.club && Math.hypot(o.mark.x - shot.mark.x, o.mark.y - shot.mark.y) < 0.45;
  if (book.some((o) => near(o) && o.strain >= shot.strain)) return [...book];
  return [...book.filter((o) => !near(o)), shot].sort((a, b) => b.strain - a.strain).slice(0, OPENERS);
}

/** How a house is standing, in a word, from its strain. */
export function standing(strain: number): string {
  return strain >= 1 ? 'Going' : strain >= 0.8 ? 'Hanging on' : strain >= 0.5 ? 'Creaking' : strain >= 0.2 ? 'Shaken' : strain >= 0.03 ? 'Dented' : 'Solid';
}

export const CLUB_NAMES: Record<ClubId, string> = { blast: 'Blast', drill: 'Drill', sweep: 'Sweep' };
