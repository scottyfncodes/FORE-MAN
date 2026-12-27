import { h } from '../../ui/dom';
import { parFor, roundOver, roundToPar, scoreName, strokesOf, type GolfRound } from '../game/course';
import { getHole, type HoleDef } from '../game/holes';
import { fmtPar, sayPar } from '../game/round';

/** PLAY words the way a sentence wants them: "Hole in one", not "HOLE IN ONE". */
export const said = (word: string): string => word.charAt(0) + word.slice(1).toLowerCase();

/** How a score is marked on a card: a ring round one under (two for better), a box round one over (two for worse). */
export function markClass(d: number): string {
  return d <= -2 ? ' ring two' : d === -1 ? ' ring' : d === 1 ? ' box' : d >= 2 ? ' box two' : '';
}

/** The scorecard, ruled and marked the way a golf card is. Holes not played yet stay blank. */
export function golfCard(r: GolfRound): HTMLElement {
  const rows = r.holes.map((id, i) => {
    const hole = getHole(id) as HoleDef;
    const s = r.card[i];
    const d = s ? s.strokes - hole.par : 0;
    const now = !s && i === r.card.length && !roundOver(r);
    return h(
      'tr',
      { class: s ? '' : now ? 'now' : 'blank' },
      h('td', { text: String(i + 1) }),
      h('th', { scope: 'row', text: hole.name }),
      h('td', { text: String(hole.par) }),
      h('td', {}, h('span', { class: `dy-mark${s ? markClass(d) : ''}`, 'aria-label': s ? `${s.strokes}, ${said(scoreName(s.strokes, hole.par, s.up))}` : 'not played', text: s ? String(s.strokes) : '' })),
    );
  });
  return h(
    'table',
    { class: 'dy-scorecard' },
    h('thead', {}, h('tr', {}, h('th', { scope: 'col', colspan: '2', text: 'Hole' }), h('th', { scope: 'col', text: 'Par' }), h('th', { scope: 'col', text: 'You' }))),
    h('tbody', {}, ...rows),
    h('tfoot', {}, h('tr', {}, h('th', { scope: 'row', colspan: '2', text: 'Total' }), h('td', { text: String(parFor(r.holes)) }), h('td', { text: r.card.length ? String(strokesOf(r)) : '' }))),
  );
}

/** A score to par, big, the way the leaderboard has it. */
export function bigScore(d: number): HTMLElement {
  return h('b', { class: d < 0 ? 'under' : d > 0 ? 'over' : '', 'aria-label': sayPar(d), text: fmtPar(d) });
}

/** Where a round stands, in words: "2 under par after 4 holes". */
export const roundLine = (r: GolfRound): string => (r.card.length ? `${sayPar(roundToPar(r)).replace(/^l/, 'L')} after ${r.card.length} hole${r.card.length === 1 ? '' : 's'}` : 'On the first tee');
