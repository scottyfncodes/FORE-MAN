import { h } from '../../ui/dom';
import { TIPPING } from '../game/holes';

/**
 * What a golf hole puts on screen that nothing else in the game does: the putting line on the
 * card, and the putt itself when the house goes.
 */

/** How far along the line a house this far up has come: 0 untouched, 1 at the cup (the tipping point). */
export const rollOf = (standing: number): number => Math.max(0, Math.min(1, (1 - standing) / (1 - TIPPING / 100)));

export interface PuttLine {
  el: HTMLElement;
  /** Rolls the ball to where the house is now. */
  roll(standing: number): void;
  /** Marks where the ball lay after a stroke. */
  mark(standing: number): void;
  sink(): void;
  reset(): void;
}

/**
 * The putting line: a ball on its way to a cup. It rolls as the house comes down and drops when
 * the house is past saving. Each stroke leaves a mark where the ball came to rest.
 */
export function puttLine(): PuttLine {
  const ball = h('i', { class: 'gh-ball' });
  const marks = h('span', { class: 'gh-marks' });
  const el = h('div', { class: 'gh-putt', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': 'How much of the house is down' }, h('span', { class: 'gh-green' }), marks, h('i', { class: 'gh-cup' }), h('i', { class: 'gh-pin', html: PIN }), ball);
  const roll = (standing: number): void => {
    el.style.setProperty('--roll', rollOf(standing).toFixed(4));
    el.setAttribute('aria-valuenow', String(Math.round((1 - standing) * 100)));
  };
  return {
    el,
    roll,
    mark: (standing) => {
      const m = h('i', {});
      m.style.setProperty('--at', rollOf(standing).toFixed(4));
      marks.append(m);
    },
    sink: () => el.classList.add('sunk'),
    reset: () => {
      marks.replaceChildren();
      el.classList.remove('sunk');
      roll(1);
    },
  };
}

/** The pin from the app's own mark, with the house for a flag. */
const PIN = '<svg viewBox="150 60 280 370" aria-hidden="true"><rect x="174" y="72" width="39" height="350" fill="currentColor"/><path d="M212.8 169.6L316.5 78.9L420.2 169.6V288.4H335.9V223.6H297V288.4H212.8Z" fill="#f2b705" stroke="#221b14" stroke-width="10" stroke-linejoin="round"/></svg>';

export interface Putt {
  /** How far the ball has run, 0..1. */
  roll(k: number): void;
  /** The ball drops. */
  drop(): void;
  remove(): void;
}

/**
 * The putt that goes with the house: a green across the foot of the screen, and a ball that runs
 * at the cup as the last of the building comes down behind it.
 */
export function createPutt(host: HTMLElement, calm: boolean): Putt {
  // Drawn 170 high and as wide as the screen is at that scale, so on a phone on its side the green stays a strip and the house stays in view.
  const wide = host.clientWidth || window.innerWidth;
  const high = Math.max(108, Math.min(260, (host.clientHeight || window.innerHeight) * 0.27));
  const V = Math.round((170 * wide) / high);
  /** The cup: over to the right, or in the middle of a wide screen, where the house is on the right. */
  const CUP = { x: Math.round(V > 700 ? V * 0.45 : V * 0.8), y: 84 };
  /** Where the ball comes in, and the bend it takes to get there. */
  const FROM = { x: -14, y: 128 };
  const BEND = { x: CUP.x * 0.52, y: 150 };
  const hill = (top: number): string => `M-20 ${top}Q${V / 2} ${top - 34} ${V + 20} ${top}`;
  const stripe = (top: number): string => `${hill(top)}V${top + 22}Q${V / 2} ${top - 12} -20 ${top + 22}Z`;
  const el = h('div', { class: `gh-holeout${calm ? ' calm' : ''}`, 'aria-hidden': 'true' });
  el.style.height = `${high}px`;
  el.innerHTML = `<svg viewBox="0 0 ${V} 170">
    <path d="${hill(78)}V200H-20Z" fill="#7d8f3e" stroke="#221b14" stroke-width="3"/>
    <path d="${stripe(104)}" fill="#8c9e49"/>
    <path d="${stripe(148)}" fill="#8c9e49"/>
    <ellipse cx="${CUP.x}" cy="${CUP.y}" rx="17" ry="6.5" fill="#1b140d"/>
    <g class="gh-flag" style="transform-origin:${CUP.x}px ${CUP.y}px"><rect x="${CUP.x - 1.6}" y="-26" width="3.6" height="${CUP.y + 27}" fill="#fbf4e6" stroke="#221b14" stroke-width="1.4"/><path d="M${CUP.x + 2} 2l19-17 19 17v22h-15V12h-8v12H${CUP.x + 2}z" fill="#f2b705" stroke="#221b14" stroke-width="2" stroke-linejoin="round"/></g>
    <ellipse class="gh-shade" rx="8" ry="3" fill="#221b14" opacity="0.35"/>
    <circle class="gh-roller" r="8.5" fill="#fffdf6" stroke="#221b14" stroke-width="1.8"/>
    <path d="M${CUP.x - 17} ${CUP.y}a17 6.5 0 0 0 34 0v14h-34z" fill="#8c9e49" class="gh-lip"/>
  </svg>`;
  host.append(el);
  const ball = el.querySelector('.gh-roller') as SVGCircleElement;
  const shade = el.querySelector('.gh-shade') as SVGEllipseElement;
  const put = (k: number): void => {
    const u = 1 - k;
    const x = u * u * FROM.x + 2 * u * k * BEND.x + k * k * CUP.x;
    const y = u * u * FROM.y + 2 * u * k * BEND.y + k * k * CUP.y;
    // A little smaller as it runs away up the green.
    const s = 1.25 - 0.4 * k;
    ball.setAttribute('transform', `translate(${x.toFixed(1)} ${(y - 6 * s).toFixed(1)}) scale(${s.toFixed(3)})`);
    shade.setAttribute('transform', `translate(${(x + 2).toFixed(1)} ${(y + 1).toFixed(1)}) scale(${s.toFixed(3)})`);
  };
  put(0);
  requestAnimationFrame(() => el.classList.add('in'));
  return {
    roll: (k) => put(Math.max(0, Math.min(0.985, k))),
    drop: () => {
      put(1);
      el.classList.add('dropped');
    },
    remove: () => el.remove(),
  };
}

/** The tee sign: which hole, what it is called, and its par. It stands for a moment and goes. */
export function teeSign(host: HTMLElement, kicker: string, name: string, par: number): void {
  const el = h('div', { class: 'dy-tee', 'aria-hidden': 'true' }, h('span', { class: 'dy-tee-no', text: kicker }), h('b', { text: name }), h('div', { class: 'dy-tee-row' }, h('span', { text: `Par ${par}` })));
  host.append(el);
  const gone = (): void => {
    el.classList.add('gone');
    window.setTimeout(() => el.remove(), 320);
  };
  const timer = window.setTimeout(gone, 1900);
  host.addEventListener('pointerdown', () => (window.clearTimeout(timer), gone()), { once: true, capture: true });
}
