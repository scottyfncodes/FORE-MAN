import { DEG, clamp, lerp } from './math';
import type { Part } from './parts';

/**
 * The placed shot: put the mark on the house, pull for power, bend it for angle, let go. This module
 * is the pure part: what each club does, and the flight that meets the mark. The World flies it and
 * breaks things (sim/world.ts, the slugs); the attempt keeps the score (sim/attempt.ts).
 *
 * Three clubs, three shapes of damage, so choosing one is choosing where the house loses its legs:
 *  - BLAST is a ball: it punches in along its line and goes off as deep as the pull sends it.
 *  - DRILL is a line: straight through everything it is lined up with, cracking the wall round each hole.
 *  - SWEEP is a cut: two balls on a chain that open along the wall and take a course out of it.
 *
 * Nothing is random. The same mark, pull and bend on the same house always do the same thing, so a
 * shot found once can be played again, and one that nearly worked can be made to.
 */

export type ClubId = 'blast' | 'drill' | 'sweep';
export const CLUBS: readonly ClubId[] = ['blast', 'drill', 'sweep'];

export interface Swing {
  club: ClubId;
  /** The spot on the house the shot is flown to meet. */
  mark: { x: number; y: number; z: number };
  /** 0..1. Soft shots drop in steep and stop early; hard ones fly flat and go deep. */
  power: number;
  /** -1..1: how far round the ball is bent. Below zero it swings out right and comes in heading left. */
  bend: number;
}

export const SHOT_TUNING = {
  /** Height the ball leaves the tee at. */
  teeY: 0.24,
  /** Launch speed against the slowest that would get there at all: a lob, up to a line drive. */
  speed: [1.03, 2.7] as [number, number],
  /** Heading into the wall at full bend, degrees off the straight line. */
  maxBend: 48,
  /** How big the ball is against what it hits. */
  radius: 0.2,
  /** A part near its limit gives sooner: damage times (1 + bite x load / capacity). */
  bite: 1.1,
  blast: {
    /** Metres of open room it covers past the first thing it touches, softest to hardest. Punching through costs some. */
    reach: [0.5, 9] as [number, number],
    /** Radius (m) and strength where it goes off. */
    radius: 3.7,
    core: 0.95,
    hole: 0.5,
  },
  drill: {
    reach: [2.5, 22] as [number, number],
    hole: 0.6,
    /** The hole is this much wider in a part at its limit: a line through loaded parts is worth lining up. */
    stress: 1.1,
    /** It leaves the wall round its line cracked, out to here, with this much of its strength: easy meat for the next shot. */
    crack: 1.7,
    keep: 0.35,
  },
  sweep: {
    /** Metres of brick the chain cuts, both ways together. Openings are free. */
    reach: [2, 9] as [number, number],
    /** Half the height of the cut, and how far in from the face it goes. */
    halfH: 0.32,
    depth: 0.5,
    speed: 17,
    /** The furthest one end runs from where it hit. */
    run: 7.5,
  },
  /** What punching through costs, in metres of reach, by part. */
  cost: { glass: 0.1, frame: 0.2, door: 0.5, furniture: 0.4, tile: 0.35, ridge: 0.9, deck: 0.8, partition: 1.1, stair: 0.8, floor: 1.4, column: 1, beam: 1.2, brick: 2.4, lintel: 3, other: 1 } as Record<string, number>,
  /** New brick costs this many times as much to punch through. */
  newBrick: 3,
  /** What the chain pays, in metres of cut, by part. */
  cut: { glass: 0, frame: 0.03, door: 0.15, furniture: 0.1, tile: 0.08, ridge: 1.2, deck: 0.6, partition: 0.25, stair: 0.2, floor: 0.8, column: 0.6, beam: 0.8, brick: 0.3, lintel: 0.7, other: 0.3 } as Record<string, number>,
};

const T = SHOT_TUNING;
const G = 9.81;

export interface Flight {
  x0: number;
  y0: number;
  z0: number;
  vx: number;
  vy: number;
  vz: number;
  /** Sideways pull until it first touches something (m/s²). */
  ax: number;
  az: number;
  /** Seconds to the mark. */
  time: number;
}

/**
 * The flight that meets the mark. The pull sets the speed, and with it how flat the shot comes in;
 * the bend is a steady sideways pull, launched off line so that it still arrives at the mark.
 */
export function flightTo(tee: { x: number; z: number }, s: Swing): Flight {
  const dx = s.mark.x - tee.x;
  const dz = s.mark.z - tee.z;
  const d = Math.max(1, Math.hypot(dx, dz));
  const h = s.mark.y - T.teeY;
  // The slowest speed that reaches (d, h), then up from there.
  const vMin = Math.sqrt(G * (h + Math.hypot(h, d)));
  const v = vMin * lerp(T.speed[0], T.speed[1], clamp(s.power, 0, 1));
  const v2 = v * v;
  const root = Math.sqrt(Math.max(0, v2 * v2 - G * (G * d * d + 2 * h * v2)));
  const pitch = Math.atan2(v2 - root, G * d);
  const vh = v * Math.cos(pitch);
  const time = d / vh;
  const ux = dx / d;
  const uz = dz / d;
  // Across the line, to the right of it seen from the tee.
  const rx = -uz;
  const rz = ux;
  const side = vh * Math.tan(clamp(s.bend, -1, 1) * T.maxBend * DEG);
  const a = (2 * side) / time;
  return { x0: tee.x, y0: T.teeY, z0: tee.z, vx: ux * vh - rx * side, vy: v * Math.sin(pitch), vz: uz * vh - rz * side, ax: rx * a, az: rz * a, time };
}

export const reachOf = (club: ClubId, power: number): number => lerp(T[club].reach[0], T[club].reach[1], clamp(power, 0, 1));

/** New brick, the pale grey patches: a chain cannot cut it and a ball gets through it at a price. */
export const isNew = (p: Part): boolean => p.kind === 'brick' && p.mat === 'foundation';
export const punchCost = (p: Part): number => (p.volatile ? 0.3 : p.knock ? 0.1 : (T.cost[p.kind] ?? (T.cost.other as number)) * (isNew(p) ? T.newBrick : 1));
export const cutCost = (p: Part): number => (p.volatile || p.knock ? 0 : isNew(p) ? Infinity : (T.cut[p.kind] ?? (T.cut.other as number)));
