import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow/latin-700.css';
import '@fontsource/barlow-condensed/latin-700.css';
import '@fontsource/barlow-condensed/latin-800.css';
import '@fontsource/saira-stencil-one/latin-400.css';
import './styles.css';
import './golf/ui/golf.css';
import { App } from './app';
import { golfPlayScreen } from './golf/ui/play';
import { demolitionPlayScreen } from './golf/ui/demolition-play';
import { dynamitePlayScreen } from './golf/ui/dynamite-play';
import { playtestFlags } from './golf/ui/playtest';
import { courseScreen, coursesScreen, frontDoorScreen, practiceScreen } from './golf/ui/clubhouse';
import { demolitionHousesScreen, demolitionTitleScreen, dynamiteStreetScreen, dynamiteTitleScreen, golfChallengesScreen, golfHousesScreen, golfSettingsScreen, golfTitleScreen } from './golf/ui/screens';

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app root');

const app = new App(root);
// The front door is golf. The other games are on the practice ground, each with a title of its own.
app.register('title', frontDoorScreen);
app.register('courses', coursesScreen);
app.register('course', courseScreen);
app.register('practice', practiceScreen);
app.register('house-in-one', demolitionTitleScreen);
app.register('demolition', demolitionPlayScreen);
app.register('demolition-houses', demolitionHousesScreen);
app.register('dynamite-golf', dynamiteTitleScreen);
app.register('dynamite', dynamitePlayScreen);
app.register('dynamite-street', dynamiteStreetScreen);
app.register('classic-golf', golfTitleScreen);
app.register('houses', golfHousesScreen);
app.register('challenges', golfChallengesScreen);
app.register('levels', golfChallengesScreen);
app.register('golf', golfPlayScreen);
app.register('golf-settings', golfSettingsScreen);
// A ?playtest session studies Classic: it opens there.
app.go(playtestFlags(location.search).houses ? 'classic-golf' : 'title');

// From the iOS Home Screen the viewport can come up short of the real screen, leaving a
// dark band under fixed layers. There the app fills the whole screen, so size to it.
const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia?.('(display-mode: standalone)').matches;
const fit = (): void => {
  const root = document.documentElement;
  let layer = window.innerHeight;
  if (standalone) {
    const { width, height } = window.screen;
    const portrait = window.matchMedia('(orientation: portrait)').matches;
    // iOS reports the screen in portrait whatever the orientation.
    const h = portrait ? Math.max(width, height) : Math.min(width, height);
    layer = Math.max(h, window.innerHeight);
    root.style.setProperty('--screen-h', `${layer}px`);
  }
  // Part of the game layer can sit below what is actually on screen (the Home Screen band,
  // a browser bar over the page). Bottom controls lift by that much so they stay in reach.
  const seen = Math.min(window.innerHeight, window.visualViewport?.height ?? window.innerHeight);
  root.style.setProperty('--lift', `${Math.max(0, Math.round(layer - seen))}px`);
};
fit();
window.addEventListener('resize', fit);
window.addEventListener('orientationchange', fit);
window.visualViewport?.addEventListener('resize', fit);

// Automation hook (used by the smoke tests).
(window as unknown as { __demoDay?: App }).__demoDay = app;

// Offline support and Home Screen install.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => undefined);
  });
}
