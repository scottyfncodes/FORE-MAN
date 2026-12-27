import { PartState } from '../sim/parts';
import { isStructure, type World } from '../sim/world';
import type { CaddieSpot, InspectView } from './solve';

/**
 * How much the caddie gives away, house by house: on the first houses it
 * points at the shot; then it only says where to look and what to watch out
 * for; from the middle of the street on, it only judges the shot you line up.
 * It never runs a shot to find out, it reads the same forecast Inspect does.
 */
export type CaddieMode = 'point' | 'explain' | 'judge';

/** A third of a wall's width and a third of its height: as close as an explaining caddie gets. */
export interface CaddieArea {
  wall: 'front' | 'left' | 'right' | 'back';
  /** Across the wall as the tee sees it: 0 left (or front end), 1 middle, 2 right (or back end). */
  across: 0 | 1 | 2;
  /** Up the wall: 0 low, 1 halfway, 2 high. */
  up: 0 | 1 | 2;
  corner: boolean;
  /** The area itself, on the wall's face (x or z runs across it). */
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  y0: number;
  y1: number;
}

const third = (v: number, lo: number, hi: number): 0 | 1 | 2 => Math.max(0, Math.min(2, Math.floor(((v - lo) / (hi - lo)) * 3))) as 0 | 1 | 2;

/** The area of the house a spot is in. */
export function caddieArea(world: World, spot: CaddieSpot): CaddieArea {
  const p = world.parts[spot.part]!;
  const { W, wallTop } = world.info;
  const box = world.info.interior;
  const wall = p.wall ?? 'front';
  const up = third(p.y, 0, wallTop);
  const y0 = (up * wallTop) / 3;
  const y1 = ((up + 1) * wallTop) / 3;
  if (wall === 'left' || wall === 'right' || (wall !== 'front' && wall !== 'back')) {
    // Along a side wall, from the front end (nearest the tee) to the back.
    const across = third(box.maxZ - p.z, 0, box.maxZ - box.minZ);
    const z1 = box.maxZ - (across * (box.maxZ - box.minZ)) / 3;
    const z0 = z1 - (box.maxZ - box.minZ) / 3;
    return { wall: wall === 'right' ? 'right' : 'left', across, up, corner: across === 0 && box.maxZ - p.z < 1.2, x0: p.x, x1: p.x, z0, z1, y0, y1 };
  }
  const across = third(p.x, -W / 2, W / 2);
  const x0 = -W / 2 + (across * W) / 3;
  return { wall, across, up, corner: Math.abs(p.x) > W / 2 - 1.2, x0, x1: x0 + W / 3, z0: p.z, z1: p.z, y0, y1 };
}

const sections = (n: number): string => (n === 1 ? 'a roof section' : `${n} roof sections`);

/** Where to look, in words: "low on the left corner of the front wall". */
export function areaWords(a: CaddieArea): string {
  const height = ['low on', 'halfway up', 'high on'][a.up];
  if (a.wall === 'left' || a.wall === 'right') return `${height} the ${['front end', 'middle', 'back end'][a.across]} of the ${a.wall} wall`;
  if (a.corner && a.across !== 1) return `${height} the ${a.across === 0 ? 'left' : 'right'} corner of the ${a.wall} wall`;
  return `${height} the ${['left side', 'middle', 'right side'][a.across]} of the ${a.wall} wall`;
}

/** Point mode (the first houses): the shot itself, lit, and what it should do. */
export function pointLine(spot: CaddieSpot): string {
  const sure = spot.roof - spot.roofChained;
  const bricks = spot.roofChained > 0 && spot.roofSure <= sure;
  if (sure && spot.roofChained) return `Hit the yellow. That brings down ${sections(sure)}, and ${spot.roofChained} more could follow if ${bricks ? 'falling bricks set off the gas' : 'the gas goes'}.`;
  if (sure) return `Hit the yellow. That brings down ${sections(sure)}.`;
  if (spot.roofChained) return `Hit the yellow. ${bricks ? 'If falling bricks set off the gas' : 'If the gas goes'}, ${sections(spot.roofChained)} could follow.`;
  return 'Hit the yellow. That is what the roof stands on.';
}

/** What the caddie lights in point mode: what a full shot there knocks out, and the part it hits. Roof pieces stay unlit, so the pulse never says "aim at the roof". */
export function pointLit(world: World, spot: CaddieSpot): number[] {
  const ok = (id: number): boolean => {
    const q = world.parts[id];
    return !!q && q.house && !q.model && q.state === PartState.Intact && !['tile', 'deck', 'ridge'].includes(q.kind);
  };
  const lit = spot.patch.filter(ok);
  if (ok(spot.struck) && !lit.includes(spot.struck)) lit.push(spot.struck);
  return lit;
}

/** What the wall at a spot is worth to the roof, in one sentence: the "why" of an explaining caddie. Counted only where the game still teaches. */
const carries = (spot: CaddieSpot, counted: boolean): string => {
  const sure = spot.roof - spot.roofChained;
  return sure ? (counted ? `The wall there carries ${sections(sure)}.` : 'The roof leans on the wall there.')
    : spot.roofChained ? 'On its own, the wall there will not bring the roof down.'
    : spot.roofSupport ? 'It holds up what the roof stands on.'
    : 'It is the weakest part of the house from the tee.';
};

/**
 * Explain mode (the middle houses): where to look, why, and what to watch out for. Nothing is lit.
 * `counted` is the teaching houses (1 to 3): how much would fall, in sections. Past them the caddie
 * never says how much will fall, and Inspect shows the load, not the outcome.
 */
export function explainLine(world: World, spot: CaddieSpot, counted = true): string {
  const sure = spot.roof - spot.roofChained;
  const where = `Look ${areaWords(caddieArea(world, spot))}.`;
  const why = carries(spot, counted);
  // The gas only goes if bricks falling on a bottle set it off: say so, it is the shakiest part of the claim.
  const onlyBricks = spot.roofChained > 0 && spot.roofSure <= sure;
  const goes = onlyBricks ? 'If falling bricks set a bottle off' : 'If a bottle goes';
  const gas = spot.roofChained
    ? counted
      ? `There is gas beside it. ${goes}, ${sure ? `${spot.roofChained} more could follow` : `it could take ${sections(spot.roofChained)}`}.`
      : `There is gas beside it. ${goes}, ${sure ? 'more could follow' : 'it could take some roof'}.`
    : spot.gas ? 'Mind the gas bottle beside it.' : '';
  const close = counted ? 'Inspect will show you the shot.' : 'Inspect shows where the load runs.';
  return [where, why, gas, close].filter(Boolean).join(' ');
}

/** Explain mode with nothing worth naming. */
export const EXPLAIN_NOTHING = 'Nothing up there is close to giving. A gas bottle could shake something loose. Inspect shows where the load runs.';

/** What the judge read for a lined-up shot: at the pull it is set to, whether that reaches, and the same spot pulled all the way when the pull is short of it. */
export interface Judged {
  at: InspectView;
  reach: boolean;
  pull: number;
  full: InspectView | null;
  /** Where the flight really crosses the face the player aimed at, wind and all (aim.ts crossing): what a lean is read from. */
  landed?: { x: number; y: number; z: number } | null;
}

/** The first line a judging caddie gives when nothing is lined up: how to line one up. */
export const JUDGE_NOTHING = 'Tap the spot you would hit, then ask me. I judge shots, I do not pick them.';

/** The verdict on a shot as good as the best on the house. */
const KEEP = 'I would not change it.';

/** What a reading does, in a few words ("it takes roof with it"), for the full-pull aside. Never how much. */
const does = (v: InspectView): string => {
  const sure = v.roof - v.roofChained;
  if (sure) return 'it takes roof with it';
  if (v.roofChained) return 'the gas could take some roof';
  return v.sure.length ? 'it brings some of the wall down' : 'it knocks a hole in it';
};

/**
 * Judge mode (the later houses): what the caddie thinks of the shot you have
 * lined up, from the same reading Inspect gives, set against the best it can
 * find on the house, without saying where that is, or how much will fall. When the pull is short of
 * full and a full pull at the same spot does more, it says so: a tapped spot
 * keeps whatever pull was last set, and the player should know it matters.
 * When the shot is not one it would keep, a lean (which way the best spot
 * lies from it, see lean) follows the verdict; when it falls short at this
 * pull, without higher or lower.
 */
export function judgeLine(input: InspectView | Judged | null, best: CaddieSpot | undefined, toward: Lean | null = null): string {
  const j: Judged | null = !input ? null : 'reach' in input ? input : { at: input, reach: true, pull: 1, full: null };
  if (!j) return JUDGE_NOTHING;
  const line = judged(j, best);
  if (!toward || !best?.roof || line.endsWith(KEEP)) return line;
  // Short of the spot at this pull: the verdict says pull first, and higher or lower would read
  // as where to send the ball over it. Only which way across, or another wall, if anything.
  const l = j.reach ? toward : { ...toward, up: 0 as const };
  return j.reach || l.wall || l.across ? `${line} ${leanWords(l)}` : line;
}

function judged(j: Judged, best: CaddieSpot | undefined): string {
  const v = j.at;
  const full = j.full && (j.full.roof > v.roof || (!v.patch.length && j.full.patch.length)) ? j.full : null;
  const aside = full ? ` Pulled all the way, ${does(full)}.` : '';
  const r = full ?? v;
  // Set against the best on the house the way the caddie ranks spots: roof, then how much of it
  // comes down without bricks having to set off the gas.
  const compare = !best || !best.roof ? ''
    : r.roof >= best.roof && r.roof - r.roofMasonry >= best.roofSure ? ` ${KEEP}`
    : r.roof >= best.roof ? ' There is a surer shot on this house.'
    : r.roof ? ' There is more roof to be had on this house.'
    : ' Look for what the roof stands on.';
  if (v.hit === 'none') return `${j.reach ? 'That line does not hit anything.' : 'At this pull it drops short.'}${aside}${full ? compare : ''}`;
  if (!v.patch.length) {
    const glance = v.hit === 'house' && !v.label ? (full ? 'At this pull it glances off.' : 'That glances off. Nothing comes down.') : `That hits the ${v.hit === 'gas' ? 'gas bottle' : v.label} and glances off.`;
    return `${glance}${aside}${full ? compare : ''}`;
  }
  const sure = v.roof - v.roofChained;
  const hits = v.hit === 'object' ? `That hits the ${v.label} first. ` : v.hit === 'gas' ? 'Straight at the gas. ' : '';
  // A judgement, never a count: the caddie says whether the roof comes with it, not how much of it.
  const verdict = sure
    ? `That takes roof with it.${v.roofChained ? ` ${v.roofMasonry === v.roofChained ? 'If falling bricks set off the gas' : 'If the gas goes'}, more could follow.` : ''}`
    : v.roofChained
      ? `That is the gas talking. The wall itself holds. ${v.roofMasonry === v.roofChained ? 'If falling bricks set it off' : 'If it goes'}, some roof could follow.`
      : v.sure.length
        ? 'That brings some of it down, but the roof will not notice.'
        : 'That knocks a hole in it. Nothing follows. The roof will not notice.';
  return `${hits}${verdict}${aside}${compare}`;
}

/** Shots in a row that bring no roof down before an explaining caddie sends the player to its surest spot. */
export const ESCALATE_AFTER = 2;

/**
 * The spot to send a stuck player to: of the spots the caddie's search found
 * (its own order: roof first), the one with the most roof that comes down
 * without falling bricks having to set off the gas (CaddieSpot.roofSure). The
 * best-rated spot can hang its whole claim on that one guess, the shakiest
 * link in the forecast; a player who has missed twice needs the claim the
 * structure itself makes. The caddie's order breaks ties.
 */
export function surest(spots: readonly CaddieSpot[]): CaddieSpot | undefined {
  let pick = spots[0];
  for (const sp of spots) if (sp.roofSure > pick!.roofSure) pick = sp;
  return pick;
}

/**
 * Which way the best spot lies from a shot lined up, as a judging caddie
 * says it after its verdict: another wall, or which way across and up on
 * this one. Only a direction, never how far, never lit: the player still
 * finds the shot by lining up and asking, the judge only says warmer.
 */
export interface Lean {
  /** The spot is on another wall than the one the shot meets. */
  wall: CaddieArea['wall'] | null;
  /** The wall the shot meets. */
  on: CaddieArea['wall'];
  /** Across the wall as the tee sees it: -1 further left (nearer the front end on a side wall), 1 further right (further back). */
  across: -1 | 0 | 1;
  /** -1 lower, 1 higher. */
  up: -1 | 0 | 1;
  /**
   * The spot is at the front end of a side wall, which barely shows from the tee, and the shot is on
   * the front: across and up are toward the front corner on that side, where a tap reaches it.
   */
  corner?: 'left' | 'right';
}

/** How far off (m) a shot has to be along an axis before the judge says which way: a little under a fifth of a small wall. */
export const LEAN_NEAR = 0.6;
/** Where on the front a side-wall spot is reached: this far in from the corner (m), at the spot's height. */
export const CORNER_IN = 0.3;

/**
 * The face of the house an aim is on: the face the player tapped, not the
 * part the ball goes on to meet (through a hole, that can be a side wall
 * inside). On or in front of the front wall, or up on the roof as the tee
 * sees it: the front. Out past a side or the back: that wall. Inside the
 * house, through an opening: the nearest face.
 */
export function aimFace(world: World, aim: { x: number; y: number; z: number }): CaddieArea['wall'] {
  const box = world.info.interior;
  const t = 0.15;
  if (aim.y > world.info.wallTop || aim.z >= box.maxZ - t) return 'front';
  if (aim.z <= box.minZ + t) return 'back';
  if (aim.x <= box.minX + t) return 'left';
  if (aim.x >= box.maxX - t) return 'right';
  const d: Array<[CaddieArea['wall'], number]> = [['front', box.maxZ - aim.z], ['back', aim.z - box.minZ], ['left', aim.x - box.minX], ['right', box.maxX - aim.x]];
  return d.reduce((a, b) => (b[1] < a[1] ? b : a))[0];
}

/** Which way the spot is from a lined-up aim, on the face the player aimed at (aimFace). */
export function lean(world: World, aim: { x: number; y: number; z: number }, spot: CaddieSpot): Lean {
  const p = world.parts[spot.part]!;
  const wall = caddieArea(world, spot).wall;
  const aimWall = aimFace(world, aim);
  const toward = (d: number): -1 | 0 | 1 => (Math.abs(d) > LEAN_NEAR ? (d > 0 ? 1 : -1) : 0);
  if ((wall === 'left' || wall === 'right') && aimWall === 'front') {
    const x = (wall === 'right' ? 1 : -1) * (world.info.W / 2 - CORNER_IN);
    return { wall: null, on: 'front', corner: wall, across: toward(x - aim.x), up: toward(p.y - aim.y) };
  }
  if (aimWall !== wall) return { wall, on: aimWall, across: 0, up: 0 };
  const da = wall === 'left' || wall === 'right' ? aim.z - p.z : p.x - aim.x;
  const dy = p.y - aim.y;
  return { wall: null, on: wall, across: toward(da), up: toward(dy) };
}

/** A lean in words: "Try higher, and further left.", "Try the right corner, and lower." */
export function leanWords(l: Lean): string {
  if (l.wall) return `Wrong wall. Try the ${l.wall} one.`;
  const side = ['', 'higher', 'lower'][l.up === 1 ? 1 : l.up === -1 ? 2 : 0];
  // Away from the corner: name it (at it, the height alone, as on any wall).
  if (l.corner && l.across) return `Try the ${l.corner} corner${side ? `, and ${side}` : ''}.`;
  const sideWall = l.on === 'left' || l.on === 'right';
  const across = !l.across ? '' : sideWall ? (l.across < 0 ? 'nearer the front' : 'further back') : l.across < 0 ? 'further left' : 'further right';
  if (!side && !across) return 'You are close.';
  return `Try ${[side, across].filter(Boolean).join(', and ')}.`;
}

// ------------------------------------------------------------------ golf holes

/** Share of what is still standing (by weight) that a full shot at the spot is forecast to bring down. */
export function takes(world: World, spot: CaddieSpot): number {
  const f = world.cachedForecast(spot.patch) ?? world.forecast(spot.patch);
  const weigh = (ids: Iterable<number>): number => {
    let n = 0;
    for (const id of ids) if (isStructure(world.parts[id]!)) n += world.parts[id]!.weight;
    return n;
  };
  const up = weigh(world.parts.filter((p) => p.state === PartState.Intact).map((p) => p.id));
  return up > 0 ? weigh(new Set([...spot.patch, ...f.parts])) / up : 0;
}

/** What is weak about a spot: the thing the shot is really aimed at. */
export type Weakness = 'gas' | 'crack' | 'corner' | 'wall';

export function weakness(world: World, spot: CaddieSpot): Weakness {
  const hit = [spot.struck, ...spot.patch].map((id) => world.parts[id]!);
  if (hit.some((p) => p.volatile)) return 'gas';
  if (hit.some((p) => p.fault !== undefined && p.state === PartState.Intact)) return 'crack';
  return caddieArea(world, spot).corner ? 'corner' : 'wall';
}

const WHY: Record<Weakness, string> = {
  gas: 'There is a full bottle there, and it takes whatever is next to it.',
  crack: 'There is a crack there. Break it anywhere and the whole line goes.',
  corner: 'Two walls hold each other up at that corner. Take it and neither has a friend.',
  wall: 'That stretch is holding up more than its share.',
};

/** Which way to allow for the wind, in a few words, or nothing in still air. */
export function windAdvice(wind: { x: number; z: number }): string {
  if (Math.abs(wind.x) < 0.5) return '';
  return `Aim ${wind.x > 0 ? 'left' : 'right'} of it and let the wind bring it back.`;
}

/**
 * The caddie on a golf hole, asked for and never volunteered. On the Short Course the spot is lit
 * and he says how much could go with it; past it he says where to look, why, and what the wind is
 * doing, and the shot is the player's to find.
 */
export function holeLine(world: World, spot: CaddieSpot | undefined, points: boolean): string {
  if (!spot) return 'Nothing in particular is asking for it. Hit something low and see what moves.';
  const why = WHY[weakness(world, spot)];
  if (points) {
    const share = takes(world, spot);
    const much = share > 0.7 ? 'That could be the lot.' : share > 0.4 ? 'Half the house could go with it.' : share > 0.2 ? 'A good piece of the house goes with it.' : 'It opens her up for the next one.';
    return `Hit the yellow. ${why} ${much}`;
  }
  return [`Look ${areaWords(caddieArea(world, spot))}.`, why, windAdvice(world.wind)].filter(Boolean).join(' ');
}
