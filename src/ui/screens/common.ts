import { h } from '../dom';

/** A bottom sheet over the current screen. Returns a close function. */
export function sheet(content: HTMLElement, onClose?: () => void, dismissable = true): { el: HTMLElement; close: () => void } {
  const scrim = h('div', { class: 'scrim' });
  const panel = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' }, content);
  const el = h('div', { class: 'sheet-wrap' }, scrim, panel);
  const close = (): void => {
    el.classList.add('closing');
    window.setTimeout(() => el.remove(), 180);
    onClose?.();
  };
  if (dismissable) scrim.addEventListener('click', close);
  document.body.append(el);
  requestAnimationFrame(() => el.classList.add('open'));
  return { el, close };
}
