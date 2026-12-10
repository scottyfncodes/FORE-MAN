/**
 * Interface marks drawn for this game. Bold strokes so they read at thumb size.
 */

const svg = (body: string, fill = false): string =>
  `<svg viewBox="0 0 32 32" aria-hidden="true" fill="${fill ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICON = {
  back: svg('<path d="M19 6l-9 10 9 10"/>'),
  pause: svg('<path d="M11 7v18M21 7v18"/>'),
  star: svg('<path d="M16 4l3.6 7.6 8.2 1-6 5.7 1.6 8.2L16 22.6l-7.4 3.9 1.6-8.2-6-5.7 8.2-1z"/>', true),
  lock: svg('<rect x="7" y="14" width="18" height="13" rx="2"/><path d="M11 14v-4a5 5 0 0110 0v4"/>'),
  check: svg('<path d="M6 17l6 6 14-14"/>'),
  settings: svg('<path d="M5 9h14M24 9h3M5 23h3M13 23h14"/><circle cx="21.5" cy="9" r="2.5"/><circle cx="10.5" cy="23" r="2.5"/><path d="M5 16h7M17 16h10"/><circle cx="14.5" cy="16" r="2.5"/>'),
};
