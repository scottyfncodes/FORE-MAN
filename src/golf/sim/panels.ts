import { FOUNDATION_TOP, STOREY_H, type HouseInfo } from './house';
import { PartState, type Part } from './parts';

/**
 * Bracing: brick walls are thin, and a wall on its own does not stay up. What keeps each one
 * standing is the walls it meets at the corners and the floor or roof sitting on it. So a house
 * is read as panels (one wall, one storey), each held by up to three braces: the panel at either
 * end and whatever bears on its top. An end only holds while the corner it holds by is there, so
 * knocking out a corner lets go of two walls at once. The fewer braces a panel has left, the less
 * of it has to be gone before it goes over; with none, any damage at all does it. One wall going
 * over takes a brace off its neighbours, so a house weakened in the right places comes down wall
 * by wall from one stroke.
 *
 * Everything here reads part states and nothing else, so the simulation and the forecast use the
 * same rule. Off unless a house asks for it (HouseSpec.brace).
 */

export type PanelSide = 'front' | 'back' | 'left' | 'right' | 'inside' | 'chimney';

export interface Panel {
  id: number;
  side: PanelSide;
  storey: number;
  /** The bricks (or plaster blocks) it is made of. */
  parts: number[];
  /** The panels at its ends, each with the bricks of the corner they meet at (none: they only lean on each other). */
  ends: Array<{ panel: number; corner: number[] }>;
  /** The floors, roof sections and ridge pieces that hold its top. */
  top: number[];
  /** Height it turns over about. */
  base: number;
}

/** Share of a panel that must still stand, by how many of its braces are left (0, 1, 2, 3). */
const HOLDS = [0.985, 0.74, 0.5, 0.3] as const;
/** A panel braces its neighbour while this much of it stands. */
const BRACES = 0.45;
/** How far from the corner its bricks reach (m), and the share of them that has to be there for the corner to hold. */
const CORNER = 0.75;
const CORNER_HOLDS = 0.45;

export function buildPanels(parts: readonly Part[], info: HouseInfo): Panel[] {
  const out: Panel[] = [];
  const byKey = new Map<string, Panel>();
  const panel = (key: string, side: PanelSide, storey: number): Panel => {
    let p = byKey.get(key);
    if (!p) {
      p = { id: out.length, side, storey, parts: [], ends: [], top: [], base: FOUNDATION_TOP + storey * STOREY_H };
      byKey.set(key, p);
      out.push(p);
    }
    return p;
  };
  const level = (y: number): number => Math.max(0, Math.min(info.storeys - 1, Math.floor((y - FOUNDATION_TOP) / STOREY_H)));
  for (const p of parts) {
    if (!p.house) continue;
    if (p.kind === 'partition') panel(`${p.bond}`, 'inside', level(p.y)).parts.push(p.id);
    else if (p.tags.includes('chimney') && p.kind === 'brick') panel('chimney', 'chimney', 0).parts.push(p.id);
    // Gables count with the top storey of their side wall; the footing never goes over.
    else if (p.wall && (p.kind === 'brick' || p.kind === 'lintel')) panel(`${p.wall}${level(p.y)}`, p.wall, level(p.y)).parts.push(p.id);
  }
  const at = (key: string, cx?: number, cz = 0): Panel['ends'] => {
    const q = byKey.get(key);
    return q ? [{ panel: q.id, corner: cx === undefined ? [] : cornerOf(q, cx, cz) }] : [];
  };
  const cornerOf = (q: Panel, cx: number, cz: number): number[] => q.parts.filter((i) => Math.hypot((parts[i] as Part).x - cx, (parts[i] as Part).z - cz) < CORNER);
  const { minX, maxX, minZ, maxZ } = info.interior;
  for (const p of out) {
    if (p.side === 'chimney') {
      // The stack leans on the top of the wall it stands against.
      p.ends = at(`right${info.storeys - 1}`);
      continue;
    }
    if (p.side === 'inside') p.ends = [...at(`front${p.storey}`), ...at(`back${p.storey}`)];
    else {
      const k = p.storey;
      const z = p.side === 'front' ? maxZ : minZ;
      const x = p.side === 'left' ? minX : maxX;
      p.ends = p.side === 'front' || p.side === 'back' ? [...at(`left${k}`, minX, z), ...at(`right${k}`, maxX, z)] : [...at(`front${k}`, x, maxZ), ...at(`back${k}`, x, minZ)];
      // A corner belongs to both walls that meet at it.
      const [c0, c1] = p.side === 'front' || p.side === 'back' ? [[minX, z], [maxX, z]] : [[x, maxZ], [x, minZ]];
      p.ends.forEach((e, i) => e.corner.push(...cornerOf(p, ((i ? c1 : c0) as number[])[0] as number, ((i ? c1 : c0) as number[])[1] as number)));
    }
    const mine = new Set(p.parts);
    const last = p.storey === info.storeys - 1;
    const over = p.base + STOREY_H;
    for (const q of parts) {
      if (!q.house) continue;
      const roof = (q.kind === 'deck' && q.tags.includes('roof')) || q.kind === 'ridge';
      if (!roof && q.kind !== 'floor') continue;
      const bears = q.groups.some((g) => g.some((m) => mine.has(m)));
      // Partitions and side walls are held by the floor or roof over them without carrying it.
      const beside = p.side !== 'front' && p.side !== 'back' && (last ? roof && spans(q, p, parts) : q.kind === 'floor' && Math.abs(q.y - over) < 0.5 && spans(q, p, parts));
      if (bears || beside) p.top.push(q.id);
    }
  }
  return out;
}

/** The floor or roof piece passes over (or meets) a panel that runs front to back. */
function spans(q: Part, p: Panel, parts: readonly Part[]): boolean {
  const x = (parts[p.parts[0] as number] as Part).x;
  return Math.abs(q.x - x) <= q.hx + 0.4;
}

const share = (ids: readonly number[], parts: readonly Part[]): number => {
  let up = 0;
  for (const i of ids) if ((parts[i] as Part).state === PartState.Intact) up++;
  return ids.length ? up / ids.length : 0;
};

/** The panels that cannot stay up as the house is now: damaged past what their remaining braces allow. */
export function unbraced(panels: readonly Panel[], parts: readonly Part[], brace: number): Panel[] {
  const up = panels.map((p) => share(p.parts, parts));
  return panels.filter((p) => {
    const f = up[p.id] as number;
    if (f <= 0) return false;
    if (p.side === 'chimney') return p.ends.length > 0 && (up[(p.ends[0] as Panel['ends'][number]).panel] as number) < BRACES;
    let braces = 0;
    for (const e of p.ends) if ((up[e.panel] as number) >= BRACES && (!e.corner.length || share(e.corner, parts) >= CORNER_HOLDS)) braces++;
    if (p.top.length && share(p.top, parts) >= 0.5) braces++;
    return f < Math.min(0.985, (HOLDS[braces] as number) * brace);
  });
}
