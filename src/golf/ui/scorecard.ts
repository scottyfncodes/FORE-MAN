import type { App } from '../../app';
import { h } from '../../ui/dom';
import { sheet } from '../../ui/screens/common';
import { dynamiteDef } from '../game/dynamite';
import { getHouse, type HouseDef } from '../game/houses';
import { finished, fmtPar, parTotal, sayPar, strokes, toPar, type StreetRound } from '../game/round';

/** A day (YYYY-MM-DD) as a person writes it. */
export function dayName(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y as number, (m as number) - 1, d as number).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
}

/**
 * The card, marked the way a golf card is: a ring round a score under par (two for an eagle or
 * better), a box round one over. Houses never reached stay blank.
 */
function table(r: StreetRound): HTMLElement {
  const rows = r.houses.map((id, i) => {
    const hd = getHouse(id) as HouseDef;
    const par = dynamiteDef(hd).par;
    const hole = r.card[i];
    const d = hole ? strokes(hole) - par : 0;
    const mark = !hole ? '' : d <= -2 ? ' ring two' : d === -1 ? ' ring' : d === 1 ? ' box' : d >= 2 ? ' box two' : '';
    const out = !hole && r.bust && i === r.card.length;
    return h(
      'tr',
      { class: hole ? '' : 'blank' },
      h('td', { text: hd.number }),
      h('th', { scope: 'row', text: hd.name }),
      h('td', { text: String(par) }),
      h('td', {}, h('span', { class: `dy-mark${mark}${out ? ' out' : ''}`, 'aria-label': hole ? `${strokes(hole)}, ${sayPar(d)}` : out ? 'still standing' : 'not played', text: hole ? String(strokes(hole)) : out ? '✕' : '' })),
    );
  });
  const used = r.card.reduce((n, k) => n + strokes(k), 0);
  return h(
    'table',
    { class: 'dy-scorecard' },
    h('thead', {}, h('tr', {}, h('th', { scope: 'col', colspan: '2', text: 'House' }), h('th', { scope: 'col', text: 'Par' }), h('th', { scope: 'col', text: 'You' }))),
    h('tbody', {}, ...rows),
    h('tfoot', {}, h('tr', {}, h('th', { scope: 'row', colspan: '2', text: 'Total' }), h('td', { text: String(parTotal(r)) }), h('td', { text: String(used) }))),
  );
}

/** The end of a round: how it went, the card, and another one. */
export function scorecardSheet(app: App, r: StreetRound, opts: { best: boolean; quote: string; onClose: () => void }): void {
  const daily = r.kind === 'daily';
  const done = finished(r);
  const score = toPar(r);
  const n = r.card.length;
  let gone = false;
  const leave = (go: () => void): void => {
    if (gone) return;
    gone = true;
    s.close();
    go();
  };
  const body = h(
    'div',
    { class: 'sheet-body dd dd-sheet dy-done dy-round-done' },
    h('p', { class: 'dd-kicker', text: daily ? `Daily round · ${dayName(r.day)}` : 'A round of the street' }),
    h('div', { class: 'dy-score' }, h('h2', { text: done ? (daily ? 'All five down' : 'The street is down') : n === 0 ? 'Still standing' : `${n} house${n === 1 ? '' : 's'} down` }), done ? h('b', { class: score < 0 ? 'under' : score > 0 ? 'over' : '', 'aria-label': sayPar(score), text: fmtPar(score) }) : null),
    opts.best ? h('p', { class: 'dy-best', text: daily ? 'Your best today' : 'Your best round' }) : null,
    h('p', { class: 'dd-quote', text: opts.quote }),
    table(r),
    h(
      'div',
      { class: 'sheet-actions' },
      h('button', { class: 'btn primary lg', text: daily ? 'Play it again' : 'New round', onClick: () => leave(() => (app.golf.startRound(r.kind), app.go('dynamite', { round: r.kind }))) }),
      h('button', { class: 'btn ghost', text: 'Home', onClick: () => leave(() => app.go('dynamite-golf')) }),
    ),
  );
  const s = sheet(body, opts.onClose, false);
}
