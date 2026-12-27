import { describe, expect, it } from 'vitest';
import { normalizeDamage } from '../src/golf/game/course';
import { TIPPING, getHole, holeLevel } from '../src/golf/game/holes';
import { PartState } from '../src/golf/sim/parts';
import { Session } from '../src/golf/sim/session';
import { World, isStructure, type SimEvent } from '../src/golf/sim/world';
import { pureShotAt } from '../src/golf/game/solve';

/** The parts of a hole that golf is played with: cracks, walls that lean on each other, damage that stays, and the tipping point. */
const hole = (id: string): Session => new Session(holeLevel(getHole(id)!), 7, { fastResolve: true });
const run = (w: World, seconds: number): SimEvent[] => {
  for (let i = 0; i < seconds * 120; i++) w.step();
  return w.drainEvents();
};
/** Has parts break on the next step, the way a shot breaks them. */
const knock = (w: World, ids: number[]): void => ids.forEach((id) => w.condemned.set(id, 0));
const isUp = (w: World, id: number): boolean => w.parts[id]!.state === PartState.Intact;

describe('a crack', () => {
  it('broken anywhere unzips from end to end, and the caddie forecast says so', () => {
    const s = hole('s1');
    const w = s.world;
    const line = w.parts.filter((p) => p.fault === 0);
    expect(line.length).toBeGreaterThan(4);
    const mid = line.sort((a, b) => a.y - b.y)[Math.floor(line.length / 2)]!;
    const said = w.forecast([mid.id]).parts;
    const a = pureShotAt(w, 'standard', mid, 1);
    expect(a.reach).toBe(true);
    s.fire(a.shot);
    const ev = run(w, 4);
    expect(ev.filter((e) => e.t === 'fault')).toHaveLength(1);
    expect(line.filter((p) => isUp(w, p.id))).toHaveLength(0);
    for (const p of line) if (p.id !== mid.id) expect(said, `brick ${p.id}`).toContain(p.id);
  });
});

describe('walls', () => {
  it('stand by their corners: one that has lost both leans, then goes over outward', () => {
    const w = hole('s1').world;
    const front = w.panels.find((p) => p.side === 'front')!;
    expect(run(w, 2).filter((e) => e.t === 'lean')).toHaveLength(0);
    knock(w, front.ends.flatMap((e) => e.corner).concat(front.parts.filter((i) => Math.abs(w.parts[i]!.x) > w.info.W / 2 - 0.8)));
    const ev = run(w, 5);
    expect(ev.some((e) => e.t === 'lean')).toBe(true);
    expect(ev.some((e) => e.t === 'topple' && e.side === 'front')).toBe(true);
    const fell = w.debris.filter((d) => front.parts.includes(d.part));
    expect(fell.length).toBeGreaterThan(10);
    expect(fell.reduce((n, d) => n + d.z, 0) / fell.length).toBeGreaterThan(0);
  });

  it('do not lean on a house that is not a hole', () => {
    const w = new World({ ...getHole('s1')!.spec, brace: undefined }, getHole('s1')!.yard, 7);
    expect(w.panels).toHaveLength(0);
  });
});

describe('a hole', () => {
  it('goes down the moment the house is past the tipping point, with strokes counted and nothing else asked', () => {
    const s = hole('s1');
    let done = 0;
    s.onComplete = () => void done++;
    const bricks = s.world.parts.filter((p) => isStructure(p));
    let gone = 0;
    // Take the house away a little at a time, from the top.
    for (const p of bricks.sort((a, b) => b.y - a.y || a.id - b.id)) {
      if (done) break;
      expect(s.world.standing() * 100).toBeGreaterThan(TIPPING);
      knock(s.world, [p.id]);
      s.step();
      gone++;
    }
    expect(gone).toBeLessThan(bricks.length);
    expect(s.world.standing() * 100).toBeLessThanOrEqual(TIPPING);
    expect([done, s.completed]).toEqual([1, true]);
    s.step();
    expect(done).toBe(1);
  });

  it('is picked up at double par if the house still stands', () => {
    const s = hole('s1');
    let failed = 0;
    s.onFail = () => void failed++;
    for (let i = 0; i < s.level.par * 2; i++) {
      // Out into the desert, every one.
      s.fire({ ball: 'standard', yaw: 70, pitch: 30, power: 1 });
      for (let k = 0; k < 120 * 20 && s.phase === 'flight'; k++) s.step();
    }
    expect([failed, s.failed, s.completed, s.shotsUsed]).toEqual([1, true, false, s.level.par * 2]);
  });

  it('left half down comes back half down: same bricks, same score, standing still', () => {
    const s = hole('t1');
    const w = s.world;
    const at = w.parts.find((p) => p.fault === 0 && p.y > 1.5)!;
    s.fire(pureShotAt(w, 'standard', at, 1).shot);
    for (let k = 0; k < 120 * 20 && !(s.phase === 'aim' && w.settled); k++) s.step();
    const kept = JSON.parse(JSON.stringify(w.damage())) as ReturnType<World['damage']>;
    expect(kept.gone.length).toBeGreaterThan(5);
    expect(normalizeDamage(kept)).toEqual(kept);
    const back = hole('t1').world;
    back.restore(kept);
    expect(back.standing()).toBeCloseTo(w.standing(), 6);
    expect(back.damage()).toEqual(kept);
    const ev = run(back, 3);
    expect(ev.filter((e) => e.t === 'release' || e.t === 'topple')).toHaveLength(0);
  });

  it('keeps a brick that is all but gone in the save', () => {
    const w = hole('s1').world;
    const p = w.parts.find((q) => q.kind === 'brick')!;
    p.hp = 0.0004;
    expect(normalizeDamage(JSON.parse(JSON.stringify(w.damage())))).toEqual({ gone: [], worn: [[p.id, 0.01]] });
  });

  it('takes the last of the house down when it lets go, front door and all', () => {
    const s = hole('s1');
    s.world.letGo();
    run(s.world, 9);
    expect(s.world.standing()).toBeLessThan(0.02);
    expect(s.world.parts.filter((p) => p.kind === 'door' && p.state === PartState.Intact)).toHaveLength(0);
  });
});
