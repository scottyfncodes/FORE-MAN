import type { App, ScreenInstance } from '../../app';
import { h } from '../../ui/dom';
import { sheet } from '../../ui/screens/common';
import { dailyHoles, holeInPlay, parFor, roundToPar, untouched, type GolfRound } from '../game/course';
import { COURSES, getCourse, getHole, type CourseDef, type HoleDef } from '../game/holes';
import { fmtPar } from '../game/round';
import { todayKey } from '../save';
import { World } from '../sim/world';
import { bigScore, golfCard, markClass, roundLine } from './card';
import { elevation, skyline } from './elevation';
import { dayName } from './scorecard';
import { pageHead, titleShell } from './screens';

/** The front door, the courses and the practice ground: everything between rounds. */

const holesOf = (n: number, par: number): string => `${n} holes, par ${par}`;
const strokesWord = (n: number): string => `${n} stroke${n === 1 ? '' : 's'}`;

/** The hole in play, standing the way it was left. */
function worldOf(hole: HoleDef, r?: GolfRound): World {
  const w = new World(hole.spec, hole.yard, 7);
  if (r?.damage) w.restore(r.damage);
  return w;
}

/**
 * The front door. The house behind the ticket is the next one to be hit, with the damage already
 * done to it, and the big button walks to its tee.
 */
export function frontDoorScreen(app: App): ScreenInstance {
  const store = app.golf;
  const id = store.golfNext();
  const saved = store.golfRound(id);
  const round = saved && !untouched(saved) ? saved : undefined;
  const course = getCourse(id);
  const holes = saved?.holes ?? (course as CourseDef).holes.map((x) => x.id);
  const hole = (round && holeInPlay(round)) ?? (getHole(holes[0] as string) as HoleDef);
  const name = course?.name ?? 'Daily round';
  const best = store.golfBest(id);
  const link = (label: string, go: () => void): HTMLElement => h('button', { class: 'dd-link', onClick: () => (app.play('tap'), go()) }, h('span', { text: label }));
  const daily = store.golfRound('daily');
  const dailyBest = store.golfDaily();
  const dailyLabel = daily && !untouched(daily) ? 'Daily · resume' : dailyBest ? `Daily · ${fmtPar(dailyBest.strokes - parFor(dailyHoles(todayKey())))}` : 'Daily round';
  const panel = h(
    'section',
    { class: 'dd-title-panel' },
    h(
      'div',
      { class: 'dd-house-line' },
      h('span', { class: 'dd-kicker', text: round ? `${name} · hole ${round.card.length + 1} of ${round.holes.length}` : holesOf(holes.length, parFor(holes)) }),
      h('b', { text: round ? hole.name : name }),
      h('span', { class: 'dd-house-obj' }, h('span', { text: round ? (round.card.length ? roundLine(round) : `${strokesWord(round.strokes)} played, par ${hole.par}`) : best ? `Your best is ${best.strokes}, ${fmtPar(best.strokes - parFor(holes))}` : 'Every house down, fewest strokes.' })),
    ),
    h(
      'button',
      { class: 'dd-play', onClick: () => (app.play('select'), app.go('golf', { course: id })) },
      h('span', { class: 'dd-play-label', text: round ? 'Resume' : 'Tee off' }),
      h('span', { class: 'dd-play-sub', text: round ? `Stroke ${round.strokes + 1}, par\u00a0${hole.par}` : hole.name }),
    ),
    h('nav', { class: 'dd-modes' }, link(dailyLabel, () => app.go('golf', { course: 'daily' })), link('Courses', () => app.go('courses')), link('Practice', () => app.go('practice'))),
  );
  return titleShell(app, { world: worldOf(hole, round), mood: hole.mood, tagline: 'Demolition Golf', settings: { from: 'title' }, panel });
}

// ----------------------------------------------------------------- courses

/** The courses, each drawn from the road: every house on it in the order it is played. */
export function coursesScreen(app: App): ScreenInstance {
  const store = app.golf;
  const row = (c: CourseDef, i: number): HTMLElement => {
    const par = parFor(c.holes.map((x) => x.id));
    const best = store.golfBest(c.id);
    const r = store.golfRound(c.id);
    const on = r && !untouched(r);
    return h(
      'li',
      {},
      h(
        'button',
        { class: 'gc-course', onClick: () => (app.play('select'), app.go('course', { id: c.id })) },
        h('span', { class: 'gc-head' }, h('b', { text: c.name }), best ? bigScore(best.strokes - par) : null),
        h('span', { class: 'gc-line', text: c.line }),
        skyline(c.holes, 30 + i * 60),
        h('span', { class: 'gc-foot' }, h('span', { text: holesOf(c.holes.length, par) }), h('span', { text: on ? `Hole ${r.card.length + 1} under way` : best ? `Best round ${best.strokes}` : 'No card yet' })),
      ),
    );
  };
  const today = todayKey();
  const ids = dailyHoles(today);
  const best = store.golfDaily();
  const d = store.golfRound('daily');
  const el = h(
    'main',
    { class: 'screen dd dd-page' },
    pageHead(app, 'Courses', () => app.go('title')),
    h('ol', { class: 'gc-courses' }, ...COURSES.map(row)),
    h('h3', { class: 'dd-section', text: `Daily round, ${dayName(today)}` }),
    h(
      'button',
      { class: 'gc-course', onClick: () => (app.play('select'), app.go('golf', { course: 'daily' })) },
      h('span', { class: 'gc-head' }, h('b', { text: 'Three for today' }), best ? bigScore(best.strokes - parFor(ids)) : null),
      h('span', { class: 'gc-line', text: 'The same three houses for everybody. Play them as often as you like.' }),
      skyline(ids.map((x) => getHole(x) as HoleDef), 240),
      h('span', { class: 'gc-foot' }, h('span', { text: holesOf(ids.length, parFor(ids)) }), h('span', { text: d && !untouched(d) ? `Hole ${d.card.length + 1} under way` : best ? `Best today ${best.strokes}` : 'Not played yet' })),
    ),
  );
  return { el };
}

/** One course: the round, the holes one at a time, and the best card. */
export function courseScreen(app: App, params: Record<string, string>): ScreenInstance {
  const store = app.golf;
  const c = getCourse(params.id ?? '') ?? (COURSES[0] as CourseDef);
  const ids = c.holes.map((x) => x.id);
  const par = parFor(ids);
  const best = store.golfBest(c.id);
  const saved = store.golfRound(c.id);
  const round = saved && !untouched(saved) ? saved : undefined;
  const play = (): void => (app.play('select'), app.go('golf', { course: c.id }));
  const startOver = (): void => {
    const s = sheet(
      h(
        'div',
        { class: 'sheet-body dd dd-sheet' },
        h('h2', { text: 'Start a new round?' }),
        h('p', { class: 'dd-lede', text: 'The round under way goes in the bin. Your bests stay.' }),
        h(
          'div',
          { class: 'sheet-actions stack' },
          h('button', { class: 'btn primary lg', text: 'Keep playing this one', onClick: () => (s.close(), play()) }),
          h('button', { class: 'btn ghost', text: 'New round', onClick: () => (s.close(), store.teeOff(c.id), play()) }),
        ),
      ),
    );
  };
  const row = (x: HoleDef, i: number): HTMLElement => {
    const mine = store.data.golf.holes[x.id] ?? 0;
    return h(
      'li',
      {},
      h(
        'button',
        { class: `dd-row${round && holeInPlay(round) === x ? ' current' : ''}`, 'aria-label': `Hole ${i + 1}, ${x.name}, par ${x.par}. ${mine ? `Your best is ${mine}` : 'Not holed out yet'}. Play it on its own`, onClick: () => (app.play('select'), app.go('golf', { hole: x.id })) },
        h('span', { class: 'dd-row-no', text: String(i + 1) }),
        elevation(x, true),
        h('span', { class: 'dd-row-main' }, h('b', { text: x.name }), h('small', { text: x.hint }), h('small', { class: 'dd-row-status', text: `Par ${x.par}${x.wind ? `, wind from the ${x.wind.x > 0 ? 'left' : 'right'}` : ''}` })),
        h('span', { class: 'dd-row-side' }, mine ? h('span', { class: `dy-mark gc-mark${markClass(mine - x.par)}`, text: String(mine) }) : null),
      ),
    );
  };
  const el = h(
    'main',
    { class: 'screen dd dd-page' },
    pageHead(app, c.name, () => app.go('courses')),
    skyline(c.holes),
    h('p', { class: 'dd-page-lede gc-lede', text: `${holesOf(ids.length, par)}. ${c.line}` }),
    h(
      'section',
      { class: 'gc-tee' },
      h('div', { class: 'gc-standing' }, round || best ? bigScore(round ? roundToPar(round) : (best as { strokes: number }).strokes - par) : null, h('p', {}, h('b', { text: round ? `Hole ${round.card.length + 1}, ${(holeInPlay(round) as HoleDef).name}` : best ? `Best round ${best.strokes}` : 'No card yet' }), h('small', { text: round ? roundLine(round) : best ? 'Go and beat it.' : 'Play it once and there is something to beat.' }))),
      h('button', { class: 'dd-play', onClick: play }, h('span', { class: 'dd-play-label', text: round ? 'Resume' : 'Tee off' }), h('span', { class: 'dd-play-sub', text: round ? `Stroke ${round.strokes + 1}` : holesOf(ids.length, par) })),
      round ? h('button', { class: 'dd-link', onClick: startOver }, h('span', { text: 'New round' })) : null,
    ),
    h('h3', { class: 'dd-section', text: 'Play one hole' }),
    h('ol', { class: 'dd-rows' }, ...c.holes.map(row)),
    best ? h('h3', { class: 'dd-section', text: 'Your best card' }) : null,
    best ? golfCard({ id: c.id, day: '', holes: ids, card: best.card.map((strokes) => ({ strokes, up: false })), strokes: 0, damage: null }) : null,
  );
  return { el };
}

// ---------------------------------------------------------------- practice

/** Everything that is not a round: the range, and the games the courses grew out of. */
export function practiceScreen(app: App): ScreenInstance {
  const row = (name: string, line: string, go: () => void): HTMLElement =>
    h('li', {}, h('button', { class: 'dd-row', onClick: () => (app.play('select'), go()) }, h('span', { class: 'dd-row-main' }, h('b', { text: name }), h('small', { text: line }))));
  const el = h(
    'main',
    { class: 'screen dd dd-page' },
    pageHead(app, 'Practice', () => app.go('title')),
    h('p', { class: 'dd-page-lede', text: 'Nothing here goes on a card.' }),
    h('ul', { class: 'dd-rows' }, row('Free range', 'One house, every ball in the bag, no strokes counted.', () => app.go('golf', { id: 'sandbox' })), row('Trick shots', 'Set puzzles with a shot limit.', () => app.go('challenges'))),
    h('h3', { class: 'dd-section', text: 'Other games' }),
    h('ul', { class: 'dd-rows' }, row('House in One', 'Ten houses. Each has a single shot that takes the lot.', () => app.go('house-in-one')), row('Dynamite Golf', 'Sticks fly over the house. Drive one into it.', () => app.go('dynamite-golf')), row('Classic', 'Ten houses. Only the roof has to come down.', () => app.go('classic-golf'))),
  );
  return { el };
}
