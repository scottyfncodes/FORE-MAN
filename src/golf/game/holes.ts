import type { MoodId } from '../../foreman/render/mood';
import { FOUNDATION_TOP, PALETTES, STOREY_H, tankSpots, type Fault, type HouseSpec } from '../sim/house';
import { house, oldPatch, reinforced, yardBasic, yardParty, type LevelDef } from '../sim/levels';
import { Rng, hashString } from '../sim/math';
import type { CaddieMode } from './caddie';
import { CAMPAIGN_CASCADE } from './houses';

/**
 * The courses. Every hole is a house, and it is holed out when the whole house is down: one ball,
 * every swing a stroke, and the damage stays between them.
 *
 * What makes a hole is how it stands. Cracks run up the brickwork, and breaking one takes the
 * whole line. Gas bottles set each other off. The walls hold each other up by the corners
 * (sim/panels.ts), so the right damage in the right place brings them down one after another.
 *
 * Par is measured, never guessed: `pnpm course` plays every hole with a skilled, human-handed
 * player (a good read, not a perfect one, and a hand that is a little off the beat), and par is
 * what that player averages, rounded, and never under three. tests/golf-course.test.ts replays a recorded line under par for
 * every hole, so a birdie is always there to be found.
 */

export interface HoleDef {
  id: string;
  name: string;
  /** What this hole asks, in one line. Shown on the tee. */
  hint: string;
  spec: HouseSpec;
  yard: LevelDef['yard'];
  par: number;
  mood: MoodId;
  /** Wind on the range (m/s² on the ball: x left to right, z toward the tee). The aim does not allow for it. */
  wind?: { x: number; z: number };
}

export type CourseId = 'short' | 'street' | 'boomtown';

export interface CourseDef {
  id: CourseId;
  name: string;
  line: string;
  /** How much the caddie gives away when asked: it points on the Short Course, and says where to look on the others. */
  caddie: CaddieMode;
  /** The guide shows the whole flight, and Inspect what will fall, not only the load. */
  teach: boolean;
  holes: HoleDef[];
}

/** Share of the structure (percent) that can still be up when the house is past saving: below it, the rest lets go. */
export const TIPPING = 40;

const pal = (k: keyof typeof PALETTES): HouseSpec['palette'] => PALETTES[k] as HouseSpec['palette'];

/** How big a hole a ball knocks: a patch of wall a man could walk through. */
const PUNCH = 4.2;

/** How much the walls lean on each other, by storeys: tall houses are heavy enough to come down with less help. */
const BRACE = { 1: 1.4, 2: 1, 3: 0.93 } as const;
/** How close to its limit the brickwork stands, by storeys. Any less and a house will not hold itself up. */
const STRENGTH = { 1: 0.4, 2: 0.62, 3: 0.97 } as const;

/** Top of the walls of a house this many storeys high. */
const topOf = (storeys: 1 | 2 | 3): number => FOUNDATION_TOP + storeys * STOREY_H;

/**
 * A crack: from one point on a wall up to another, wandering a little on the way, always the same
 * way for the same crack.
 */
export function crack(wall: Fault['wall'], from: [number, number], to: [number, number]): Fault {
  const rng = new Rng(hashString(`${wall}:${from}:${to}`));
  const n = Math.max(1, Math.round(Math.abs(to[1] - from[1]) / 0.75));
  const path: Fault['path'] = [];
  for (let i = 0; i <= n; i++) {
    const k = i / n;
    const jog = i === 0 || i === n ? 0 : (rng.next() - 0.5) * 0.8;
    path.push([from[0] + (to[0] - from[0]) * k + jog, from[1] + (to[1] - from[1]) * k]);
  }
  return { wall, path };
}

/** A house set up as a hole. */
const rig = (o: Parameters<typeof house>[0], faults: Fault[], bottles: number | NonNullable<HouseSpec['tanks']> = 0, more: Partial<HouseSpec> = {}): HouseSpec => {
  const spec = house(o);
  return {
    ...spec,
    cascade: CAMPAIGN_CASCADE,
    punch: PUNCH,
    strength: STRENGTH[spec.storeys],
    brace: BRACE[spec.storeys],
    faults,
    tanks: typeof bottles === 'number' ? tankSpots(spec.width ?? 9, spec.storeys, bottles) : bottles,
    ...more,
  };
};

const lo = FOUNDATION_TOP + 0.15;
const t1 = topOf(1);
const t2 = topOf(2);
const t3 = topOf(3);
const f1 = FOUNDATION_TOP + STOREY_H;

const SHORT: HoleDef[] = [
  {
    id: 's1',
    name: 'The Shed',
    hint: 'A crack at each end of the front wall. Hit one, then the other.',
    spec: rig({ storeys: 1, porch: false, chimney: false, furnish: false, palette: pal('honey') }, [crack('front', [-3.7, lo], [-3.9, t1]), crack('front', [3.8, lo], [4, t1])], 2, { brace: 1.65 }),
    yard: yardBasic,
    par: 3,
    mood: 'afternoon',
  },
  {
    id: 's2',
    name: 'Porch Light',
    hint: 'The red bottles are full. A sign on the wall means there is one inside.',
    spec: rig({ storeys: 1, chimney: false, palette: pal('rose') }, [crack('front', [3.9, lo], [3.7, t1])], 4, { brace: 1.5 }),
    yard: yardBasic,
    par: 3,
    mood: 'afternoon',
  },
  {
    id: 's3',
    name: 'Leaning Post',
    hint: 'Walls hold each other up at the corners. Take a corner, then take the other one.',
    spec: rig({ storeys: 1, porch: false, palette: pal('sand') }, [crack('front', [-3.6, lo], [-4, t1]), crack('left', [-0.8, lo], [-0.6, t1])], 1, { brace: 1.65 }),
    yard: yardBasic,
    par: 3,
    mood: 'gold',
  },
];

const STREET: HoleDef[] = [
  {
    id: 't1',
    name: 'Starter Cottage',
    hint: 'Old brick, full bottles. A gentle opener.',
    spec: rig({ storeys: 1, porch: false, chimney: false, palette: pal('honey'), zones: [oldPatch('front', -4.5, 4.5, 0.6, 3.3)] }, [crack('front', [3.8, lo], [4, t1])], 3),
    yard: yardBasic,
    par: 3,
    mood: 'afternoon',
  },
  {
    id: 't2',
    name: 'Porch House',
    hint: 'The porch is a distraction. The cracks are at the corners.',
    spec: rig({ storeys: 1, chimney: false, palette: pal('rose'), teeX: -2 }, [crack('front', [-3.8, lo], [-4, t1]), crack('left', [-0.7, lo], [-0.9, t1])], 2, { brace: 1.55 }),
    yard: yardBasic,
    par: 4,
    mood: 'afternoon',
  },
  {
    id: 't3',
    name: 'Two Up',
    hint: 'The crack runs both storeys. So does the damage.',
    spec: rig({ storeys: 2, porch: false, chimney: false, palette: pal('sand') }, [crack('front', [-3.9, lo], [-3.8, t2]), crack('front', [4, f1], [3.9, t2])], 4),
    yard: yardBasic,
    par: 3,
    mood: 'gold',
  },
  {
    id: 't4',
    name: 'Chimney Corner',
    hint: 'The chimney stands against the right wall. Lose the wall and it has to land somewhere.',
    spec: rig({ storeys: 2, palette: pal('honey'), teeX: 3 }, [crack('front', [3.9, lo], [4, t2]), crack('right', [-0.8, lo], [-1, f1])], 3),
    yard: { ...yardBasic, trees: [{ x: -8, z: 7, s: 1 }] },
    par: 4,
    mood: 'gold',
    wind: { x: 1.7, z: 0 },
  },
  {
    id: 't5',
    name: 'Wide Load',
    hint: 'Long front wall, old along the bottom. It is only held at the ends.',
    spec: rig({ storeys: 2, chimney: false, width: 10.8, palette: pal('classic'), zones: [oldPatch('front', -5.4, 5.4, 0.6, 2.1)] }, [crack('front', [-4.8, lo], [-4.6, t2]), crack('front', [4.7, lo], [4.9, f1])], 4, { brace: 0.9 }),
    yard: yardBasic,
    par: 3,
    mood: 'dust',
    wind: { x: -2, z: 0 },
  },
  {
    id: 't6',
    name: 'Deep End',
    hint: 'Deep rooms and a back wall you cannot see from here. Open the front first.',
    spec: rig({ storeys: 2, width: 10.8, depth: 7.2, palette: pal('slate') }, [crack('front', [4.8, lo], [4.7, t2]), crack('left', [-0.8, lo], [-0.7, t2])], 5),
    yard: yardParty,
    par: 4,
    mood: 'dust',
    wind: { x: 2.4, z: 0.5 },
  },
  {
    id: 't7',
    name: 'Three Up',
    hint: 'Three storeys on one ground floor. Bring the bottom down and the top follows.',
    spec: rig({ storeys: 3, porch: false, chimney: false, width: 10.8, depth: 7.2, palette: pal('rose') }, [crack('front', [-4.8, lo], [-4.7, t2]), crack('front', [4.8, lo], [4.7, f1])], 5),
    yard: yardBasic,
    par: 3,
    mood: 'gold',
    wind: { x: -2.6, z: 0 },
  },
  {
    id: 't8',
    name: 'Town House',
    hint: 'The bottom courses are poured concrete. Start higher up.',
    spec: rig({ storeys: 3, chimney: false, width: 12.6, depth: 7.2, palette: pal('sand'), zones: [reinforced('front', -6.3, 6.3, 0.6, 1.5)] }, [crack('front', [-5.7, 1.6], [-5.5, t3]), crack('front', [5.6, f1], [5.7, t3])], 6),
    yard: yardParty,
    par: 4,
    mood: 'sunset',
    wind: { x: 2.6, z: -0.4 },
  },
  {
    id: 't9',
    name: 'The Manor',
    hint: 'Old brick at the front corners, a lot of house behind it.',
    spec: rig({ storeys: 3, width: 12.6, depth: 7.2, palette: pal('classic'), zones: [oldPatch('front', -6.3, -4.2, 0.6, 9), oldPatch('front', 4.2, 6.3, 0.6, 9)] }, [crack('front', [5.7, lo], [5.6, t3]), crack('left', [-0.9, lo], [-0.8, t2])], 6),
    yard: yardParty,
    par: 4,
    mood: 'sunset',
    wind: { x: -2.9, z: 0.5 },
  },
];

const BOOMTOWN: HoleDef[] = [
  {
    id: 'b1',
    name: 'Company Store',
    hint: 'A wide shopfront with nothing behind the glass.',
    spec: rig({ storeys: 1, porch: false, chimney: false, width: 12.6, palette: pal('classic') }, [crack('front', [-5.6, lo], [-5.8, t1]), crack('front', [5.7, lo], [5.6, t1])], 3),
    yard: yardParty,
    par: 4,
    mood: 'gold',
    wind: { x: 2.2, z: 0 },
  },
  {
    id: 'b2',
    name: 'Assay Office',
    hint: 'One bottle, one crack, and they are not on the same side.',
    spec: rig({ storeys: 1, chimney: true, palette: pal('slate'), teeX: 2.5 }, [crack('right', [-0.7, lo], [-0.9, t1])], [{ x: -4, z: 0.5 }, { x: -3.2, z: -0.75, y: FOUNDATION_TOP }], { brace: 1.6 }),
    yard: yardBasic,
    par: 3,
    mood: 'gold',
    wind: { x: -2.4, z: 0 },
  },
  {
    id: 'b3',
    name: 'The Boarding House',
    hint: 'The signs mark the bottles, and most of them are upstairs.',
    spec: rig({ storeys: 2, porch: true, chimney: false, width: 10.8, palette: pal('rose') }, [crack('front', [-4.7, lo], [-4.8, t2])], [{ x: 3, z: -0.9, y: f1 }, { x: 4.4, z: -0.9, y: f1 }, { x: -0.6, z: -1, y: f1 }, { x: 4.1, z: -0.75, y: FOUNDATION_TOP }]),
    yard: yardBasic,
    par: 4,
    mood: 'dust',
    wind: { x: 2.8, z: 0.4 },
  },
  {
    id: 'b4',
    name: 'Telegraph',
    hint: 'Narrow and tall. It wants to fall over. Help it.',
    spec: rig({ storeys: 3, porch: false, chimney: false, width: 9, palette: pal('honey') }, [crack('front', [-3.9, lo], [-3.8, t3]), crack('front', [3.9, lo], [4, t2])], 4),
    yard: yardBasic,
    par: 3,
    mood: 'dust',
    wind: { x: -3, z: 0 },
  },
  {
    id: 'b5',
    name: 'The Exchange',
    hint: 'A concrete skirt and a mile of brick on top of it.',
    spec: rig({ storeys: 2, porch: false, chimney: false, width: 14.4, depth: 7.2, palette: pal('sand'), zones: [reinforced('front', -7.2, 7.2, 0.6, 1.2)] }, [crack('front', [-6.5, 1.3], [-6.6, t2]), crack('front', [6.6, 1.3], [6.5, t2]), crack('front', [1.6, f1], [1.5, t2])], 5),
    yard: yardParty,
    par: 4,
    mood: 'sunset',
    wind: { x: 2.4, z: -0.4 },
  },
  {
    id: 'b6',
    name: 'Widow Bell',
    hint: 'Trees on the line. Go over them, or find another way in.',
    spec: rig({ storeys: 2, chimney: true, palette: pal('slate'), teeX: -3 }, [crack('front', [3.8, lo], [4, t2]), crack('left', [-0.8, lo], [-0.8, t2])], 2),
    yard: { ...yardBasic, trees: [{ x: -1.2, z: 6.5, s: 0.8 }, { x: 9.5, z: 3, s: 0.9 }] },
    par: 4,
    mood: 'sunset',
    wind: { x: 1.8, z: 0.6 },
  },
  {
    id: 'b7',
    name: 'Opera House',
    hint: 'Three storeys of nothing holding up a very big roof.',
    spec: rig({ storeys: 3, porch: true, chimney: false, width: 14.4, depth: 7.2, palette: pal('rose') }, [crack('front', [-6.5, lo], [-6.6, t2]), crack('front', [6.5, lo], [6.6, t2])], 7),
    yard: yardParty,
    par: 4,
    mood: 'sunset',
    wind: { x: -2.8, z: 0 },
  },
  {
    id: 'b8',
    name: 'The Works',
    hint: 'Every bottle in town is in here. The signs say where.',
    spec: rig({ storeys: 2, porch: false, chimney: true, width: 12.6, depth: 7.2, palette: pal('classic') }, [], [{ x: -5.8, z: 0.5 }, { x: -5, z: -0.75, y: f1 }, { x: 5, z: -0.75, y: FOUNDATION_TOP }, { x: 5, z: -2.6, y: FOUNDATION_TOP }, { x: 1.2, z: -1.2, y: f1 }], { brace: 0.7 }),
    yard: yardParty,
    par: 4,
    mood: 'dusk',
    wind: { x: 3, z: 0 },
  },
  {
    id: 'b9',
    name: 'Demo Day',
    hint: 'The biggest house on the range and the stiffest wind. Bring it home.',
    spec: rig({ storeys: 3, width: 14.4, depth: 8.4, palette: pal('honey'), zones: [reinforced('front', -7.2, 7.2, 0.6, 1.2), oldPatch('left', -8.1, -0.3, 0.6, 9)] }, [crack('front', [-6.6, 1.3], [-6.4, t3]), crack('front', [6.6, 1.3], [6.5, t2]), crack('left', [-0.9, 1.3], [-0.8, t2])], 8),
    yard: yardParty,
    par: 5,
    mood: 'dusk',
    wind: { x: -3, z: 0.4 },
  },
];

export const COURSES: CourseDef[] = [
  { id: 'short', name: 'The Short Course', line: 'Three little houses. The caddie shows you the shot.', caddie: 'point', teach: true, holes: SHORT },
  { id: 'street', name: 'The Street', line: 'Nine houses, afternoon to sunset. Read the cracks, mind the wind.', caddie: 'explain', teach: false, holes: STREET },
  { id: 'boomtown', name: 'Boomtown', line: 'Nine more, bigger and meaner, with the light going.', caddie: 'explain', teach: false, holes: BOOMTOWN },
];

export const HOLES: HoleDef[] = COURSES.flatMap((c) => c.holes);

export const getHole = (id: string): HoleDef | undefined => HOLES.find((h) => h.id === id);
export const getCourse = (id: string): CourseDef | undefined => COURSES.find((c) => c.id === id);
/** The course a hole belongs to. */
export const courseOf = (id: string): CourseDef => COURSES.find((c) => c.holes.some((h) => h.id === id)) as CourseDef;

/** The hole as a level the session can run: one goal, and at double par the ball is picked up. */
export function holeLevel(h: HoleDef): LevelDef {
  return {
    id: h.id,
    mode: 'hole',
    number: '',
    title: h.name,
    blurb: h.hint,
    house: h.spec,
    yard: h.yard,
    shots: h.par * 2,
    par: h.par,
    objectives: [{ kind: 'raze', pct: TIPPING }],
    balls: {},
    powerups: {},
    wind: h.wind,
  };
}
