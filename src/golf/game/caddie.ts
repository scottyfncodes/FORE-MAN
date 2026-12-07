import { PartState } from '../sim/parts';
import type { World } from '../sim/world';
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
  if (sure && spot.roofChained) return `Hit the yellow. That brings down ${sections(sure)}, and ${spot.roofChained} more could follow if the gas goes.`;
  if (sure) return `Hit the yellow. That brings down ${sections(sure)}.`;
  if (spot.roofChained) return `Hit the yellow. If the gas goes, ${sections(spot.roofChained)} could follow.`;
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

/** Explain mode (the middle houses): where to look, why, and what to watch out for. Nothing is lit. */
export function explainLine(world: World, spot: CaddieSpot): string {
  const sure = spot.roof - spot.roofChained;
  const where = `Look ${areaWords(caddieArea(world, spot))}.`;
  const why = sure
    ? `The wall there carries ${sections(sure)}.`
    : spot.roofChained ? 'On its own, the wall there will not bring the roof down.'
    : spot.roofSupport ? 'It holds up what the roof stands on.'
    : 'It is the weakest part of the house from the tee.';
  const gas = spot.roofChained
    ? `There is gas beside it. If a bottle goes, ${sure ? `${spot.roofChained} more could follow` : `it could take ${sections(spot.roofChained)}`}.`
    : spot.gas ? 'Mind the gas bottle beside it.' : '';
  return [where, why, gas, 'Inspect will show you the shot.'].filter(Boolean).join(' ');
}

/** Explain mode with nothing worth naming. */
export const EXPLAIN_NOTHING = 'Nothing up there is close to giving. A gas bottle could shake something loose. Inspect will show you what it does.';

/**
 * Judge mode (the later houses): what the caddie thinks of the shot you have
 * lined up, from the same reading Inspect gives, set against the best it can
 * find on the house, without saying where that is.
 */
export function judgeLine(v: InspectView | null, best: CaddieSpot | undefined): string {
  if (!v || v.hit === 'none') return 'Line one up and ask me. I judge shots, I do not pick them.';
  if (!v.patch.length) return v.hit === 'house' && !v.label ? 'That glances off. Nothing comes down.' : `That hits the ${v.hit === 'gas' ? 'gas bottle' : v.label} and glances off.`;
  const sure = v.roof - v.roofChained;
  const hits = v.hit === 'object' ? `That hits the ${v.label} first. ` : v.hit === 'gas' ? 'Straight at the gas. ' : '';
  const verdict = sure
    ? `That brings down ${sections(sure)} on its own.${v.roofChained ? ` If the gas goes, ${v.roofChained} more could follow.` : ''}`
    : v.roofChained
      ? `That is the gas talking. The wall itself holds. If it goes, ${sections(v.roofChained)} could follow.`
      : v.sure.length
        ? 'That brings some of it down, but the roof will not notice.'
        : 'That knocks a hole in it. Nothing follows. The roof will not notice.';
  const compare = !best || !best.roof ? ''
    : v.roof >= best.roof ? ' I would not change it.'
    : v.roof ? ' There is more roof to be had on this house.'
    : ' Look for what the roof stands on.';
  return `${hits}${verdict}${compare}`;
}
