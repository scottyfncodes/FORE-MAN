import { h } from '../../ui/dom';

/**
 * The loud parts of the HUD, shared by Classic and Dynamite Golf: the shout across the screen, the
 * flash, the rattle, the confetti and the row of stars. All of it is layered on what the simulation
 * did; none of it changes a result. `calm` is reduced motion: no flash, no rattle, no confetti.
 */
export type ShoutTone = 'hot' | 'gold' | 'boom' | 'cool';

export interface Juice {
  /** Shouts take turns. A newer shout of the same kind replaces one still waiting. */
  shout(text: string, tone?: ShoutTone, sub?: string, slot?: string): void;
  flash(color: string): void;
  rattle(hard?: boolean): void;
  confetti(count: number): void;
}

export function createJuice(el: HTMLElement, calm: () => boolean): Juice {
  type Shout = { text: string; tone: ShoutTone; sub: string; slot: string };
  const shoutQueue: Shout[] = [];
  let shoutBusyUntil = 0;
  let shoutTimer = 0;
  const pumpShouts = (): void => {
    window.clearTimeout(shoutTimer);
    const now = performance.now();
    if (now < shoutBusyUntil) { shoutTimer = window.setTimeout(pumpShouts, shoutBusyUntil - now + 10); return; }
    const next = shoutQueue.shift();
    if (!next) return;
    el.querySelectorAll('.dd-shout').forEach((o) => o.remove());
    const node = h('div', { class: `dd-shout ${next.tone}`, 'aria-hidden': 'true' }, h('b', { text: next.text }), next.sub ? h('span', { text: next.sub }) : null);
    node.style.setProperty('--tilt', `${(next.text.length % 2 ? -1 : 1) * (3 + (next.text.length % 4))}deg`);
    // Size the word to the screen: long shouts get smaller letters, never clipped.
    const wide = el.clientWidth || window.innerWidth;
    node.style.setProperty('--fs', `${Math.round(Math.min(next.tone === 'boom' ? 120 : 96, (wide * 0.84) / (Math.max(4, next.text.length) * 0.78)))}px`);
    el.append(node);
    window.setTimeout(() => node.remove(), 1500);
    shoutBusyUntil = now + 620;
    if (shoutQueue.length) shoutTimer = window.setTimeout(pumpShouts, 630);
  };
  /** Shouts take turns. A newer shout of the same kind replaces one still waiting. */
  const shout = (text: string, tone: ShoutTone = 'hot', sub = '', slot = text): void => {
    const waiting = shoutQueue.findIndex((q) => q.slot === slot);
    const item = { text, tone, sub, slot };
    if (waiting >= 0) shoutQueue[waiting] = item;
    else if (shoutQueue.length < 3) shoutQueue.push(item);
    pumpShouts();
  };
  const flash = (color: string): void => {
    if (calm()) return;
    const node = h('div', { class: 'dd-flash', 'aria-hidden': 'true' });
    node.style.background = color;
    el.append(node);
    window.setTimeout(() => node.remove(), 420);
  };
  const rattle = (hard = false): void => {
    if (calm()) return;
    el.classList.remove('rattle', 'rattle-hard');
    void el.offsetWidth;
    el.classList.add(hard ? 'rattle-hard' : 'rattle');
    window.setTimeout(() => el.classList.remove('rattle', 'rattle-hard'), 520);
  };
  const confetti = (count: number): void => {
    if (calm()) return;
    const colors = ['#f2b705', '#ffffff', '#c8371f', '#4f8f8a', '#efe8da'];
    const wrap = h('div', { class: 'dd-confetti', 'aria-hidden': 'true' });
    for (let i = 0; i < count; i++) {
      const bit = h('i', {});
      const ball = i % 4 === 0;
      bit.className = ball ? 'ball' : 'chip';
      bit.style.left = `${(i * 37) % 100}%`;
      bit.style.background = ball ? '#f7f4ea' : (colors[i % colors.length] as string);
      bit.style.animationDelay = `${(i % 12) * 55}ms`;
      bit.style.animationDuration = `${1500 + ((i * 71) % 900)}ms`;
      bit.style.setProperty('--drift', `${((i * 53) % 160) - 80}px`);
      bit.style.setProperty('--spin', `${((i * 97) % 720) - 360}deg`);
      wrap.append(bit);
    }
    el.append(wrap);
    window.setTimeout(() => wrap.remove(), 3200);
  };
  return { shout, flash, rattle, confetti };
}

export const starRow = (n: number): HTMLElement => h('p', { class: 'dd-stars', role: 'img', 'aria-label': `${n} of 3 stars` }, ...[0, 1, 2].map((i) => h('span', { class: i < n ? 'on' : '', text: '★' })));
