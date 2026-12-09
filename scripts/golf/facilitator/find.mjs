/**
 * Runs in the page: the first visible button (or <summary>) whose accessible name, else its
 * text, matches the pattern. What a person would tap by name; never a hidden element.
 */
export function FIND(source) {
  const re = new RegExp(source);
  const visible = (e) => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !e.closest('.sheet-wrap.closing');
  };
  const name = (e) => (e.getAttribute('aria-label') || e.textContent || '').trim();
  return [...document.querySelectorAll('button, summary')].find((e) => visible(e) && !e.disabled && re.test(name(e))) || null;
}
