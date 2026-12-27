import { describe, expect, it } from 'vitest';
import { HOLES } from '../src/golf/game/holes';
import type { Shot } from '../src/golf/sim/world';
import { newHole, replay } from './golf-hole-replay';
import recorded from './golf-course.json';

/** Every hole as it is played: it stands until it is hit, and there is a way round in under par. The lines are recorded by `REC=1 pnpm course`. */
const lines = recorded as unknown as Record<string, Shot[]>;

describe.each(HOLES.map((h) => [h.id, h] as const))('hole %s', (id, h) => {
  it('stands untouched', () => {
    const w = newHole(h).world;
    for (let i = 0; i < 4 * 120; i++) w.step();
    expect(w.drainEvents().filter((e) => e.t === 'break' || e.t === 'release' || e.t === 'lean' || e.t === 'creak')).toEqual([]);
    expect(w.standing()).toBe(1);
  });

  it('goes down in a birdie or better', () => {
    const line = lines[id]!;
    expect(line.length).toBeLessThan(h.par);
    expect(replay(h, line)).toEqual({ strokes: line.length, down: true });
  });
});
