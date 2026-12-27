import type { App, ScreenInstance, ScreenName } from '../../app';
import { h } from '../../ui/dom';
import { ICON } from '../../ui/icons';
import WORDMARK from '../../brand/wordmark.svg?raw';
import { sheet } from '../../ui/screens/common';
import { demolitionDef, demolitionSetup } from '../game/demolition';
import { dynamiteDef, dynamiteJob, dynamiteYard } from '../game/dynamite';
import { HOUSES, houseLevel, type HouseDef, roofJob } from '../game/houses';
import { BAG, DAILY_HOUSES, bagOf, fmtPar, houseInPlay, sayPar, toPar } from '../game/round';
import { SPECIALS } from '../game/rewards';
import { MOODS, moodFor, type MoodId } from '../../foreman/render/mood';
import { GolfRenderer, type ViewState } from '../render/scene';
import { BALLS, type BallId } from '../sim/balls';
import { CAMPAIGN, PRECISION, SCORE_ATTACK, objectiveText, type LevelDef } from '../sim/levels';
import { World } from '../sim/world';
import { MODE_UNLOCK, modeOpen, todayKey } from '../save';
import { acesRow } from './demolition-play';
import { elevation } from './elevation';
import { ballSwatch } from './icons';

/** Header with a back button for golf pages. */
export function pageHead(app: App, title: string, back: () => void = () => app.go('classic-golf')): HTMLElement {
  return h('header', { class: 'dd-page-head' }, h('button', { class: 'dd-icon', 'aria-label': 'Back', html: ICON.back, onClick: () => (app.play('tap'), back()) }), h('h2', { text: title }), h('span'));
}

function starRow(n: number): HTMLElement {
  const el = h('span', { class: 'dd-stars small', 'aria-label': `${n} of 3 stars` });
  for (let i = 0; i < 3; i++) el.append(h('span', { class: `star${i < n ? ' on' : ''}`, html: ICON.star }));
  return el;
}

/** Stars earned on a house as a line of text, or its par before it has any. */
function starLabel(stars: number, par: number): string {
  return stars ? '★'.repeat(stars) + '☆'.repeat(3 - stars) : `par ${par}`;
}

// ------------------------------------------------------------------- title

/** What a title page is made of; the house, the camera and the drawing are the same for all of them. */
export interface TitleOpts {
  world: World;
  mood: MoodId;
  tagline: string;
  /** Set on the pages behind the front door: where Back goes. */
  back?: () => void;
  settings: Record<string, string>;
  class?: string;
  panel: HTMLElement;
}

/** A title page: the house fills the screen, the wordmark hangs over it, and the ticket says what is next. */
export function titleShell(app: App, o: TitleOpts): ScreenInstance {
  const { panel } = o;
  const canvas = h('canvas', { class: 'title-canvas', 'aria-hidden': 'true' });
  const lowPower = (navigator.hardwareConcurrency ?? 8) <= 4;
  const renderer = new GolfRenderer(canvas, o.world, { lowPower, reducedMotion: app.reducedMotion, mood: o.mood });
  const el = h(
    'main',
    { class: `screen dd dd-title${o.class ? ` ${o.class}` : ''}${MOODS[o.mood].lamps > 0.5 ? ' late' : ''}` },
    canvas,
    h(
      'header',
      { class: 'dd-title-head' },
      h('div', { class: 'dd-brand' }, h('h1', { class: 'dd-wordmark', html: WORDMARK }), h('p', { class: 'dd-tagline', text: o.tagline })),
      h(
        'div',
        { class: 'dd-title-tools' },
        o.back ? h('button', { class: 'dd-icon', 'aria-label': 'Back', html: ICON.back, onClick: () => (app.play('tap'), o.back!()) }) : null,
        h('button', { class: 'dd-icon', 'aria-label': 'Settings', html: ICON.settings, onClick: () => (app.play('tap'), app.go('golf-settings', o.settings)) }),
      ),
    ),
    panel,
  );

  const brand = el.querySelector('.dd-wordmark') as HTMLElement;
  let fitted = { w: 0, h: 0, inset: { left: 0, bottom: 0, right: 0 } };
  let raf = 0;
  let last = performance.now();
  const frame = (now: number): void => {
    raf = requestAnimationFrame(frame);
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
    last = now;
    const w = canvas.clientWidth || window.innerWidth;
    const hh = canvas.clientHeight || window.innerHeight;
    if (renderer.width !== w || renderer.height !== hh) {
      renderer.resize(w, hh);
      renderer.snapCamera();
    }
    // What the panel covers is the camera's business: the house is framed in the rest.
    if (w !== fitted.w || hh !== fitted.h) {
      const p = panel.getBoundingClientRect();
      const side = p.left > w * 0.45;
      fitted = { w, h: hh, inset: side ? { left: brand.getBoundingClientRect().right / w, bottom: 0, right: 1 - p.left / w } : { left: 0, bottom: Math.min(0.55, 1 - p.top / hh), right: 0 } };
    }
    const view: ViewState = { phase: 'intro', title: fitted.inset, ball: 'standard', yaw: Math.sin(now / 2400) * 4, pitch: 10, power: 0.1, prediction: null, guideFull: false, guideStretch: 0, golfers: 1, zoom: false, pins: [] };
    renderer.update(dt, view);
    renderer.render();
  };
  raf = requestAnimationFrame(frame);
  return { el, destroy: () => (cancelAnimationFrame(raf), renderer.dispose()) };
}

const found = (n: number): string => `${n} one-shot${n === 1 ? '' : 's'} found`;

type TitleKind = 'demolition' | 'dynamite' | 'classic';

/**
 * The titles of the other games on the practice ground, House in One, Dynamite
 * Golf and Classic: the house the player is on, one big button, and what else
 * there is to do. The front door is in clubhouse.ts.
 */
function titleScreen(app: App, kind: TitleKind): ScreenInstance {
  const store = app.golf;
  const classic = kind === 'classic';
  const placed = kind === 'demolition';
  // Once the whole street is down, Classic's title points at the next house with a star still in it.
  const done = classic && store.streetDone;
  const round = kind === 'dynamite' ? store.roundUnderWay('street') : undefined;
  const hd = placed ? store.demHouse : classic ? (done && store.nextForStars) || store.currentHouse : ((round && houseInPlay(round)) ?? store.dynHouse);
  const stars = classic ? store.houseRec(hd.id).stars : 0;
  const level = houseLevel(hd);
  const world = placed ? new World(demolitionSetup(hd).spec, dynamiteYard(hd), 1) : new World(level.house, classic ? level.yard : dynamiteYard(hd), 7);
  const started = classic && (store.houseRec(hd.id).shots > 0 || store.data.campaign.reached > 0);

  const inv = classic ? SPECIALS.filter((b) => (store.data.economy.inventory[b] ?? 0) > 0) : [];
  const play = h(
    'button',
    { class: 'dd-play', onClick: () => (app.play('select'), placed ? app.go('demolition', { id: hd.id }) : classic ? app.go('golf', { id: hd.id }) : app.go('dynamite', { round: 'street' })) },
    h('span', { class: 'dd-play-label', text: placed ? 'Play' : classic ? (started ? 'Play' : 'Start') : round ? 'Resume' : 'Tee off' }),
    h('span', { class: 'dd-play-sub', text: placed ? `House ${hd.number} · par ${demolitionDef(hd).par}` : classic ? `${hd.shots} shots · par ${hd.par}` : round ? `House ${round.card.length + 1} · ${bagOf(round) - round.spent}\u00a0sticks` : `${HOUSES.length}\u00a0houses, ${BAG.street}\u00a0sticks` }),
  );
  const link = (label: string, go: () => void): HTMLElement => h('button', { class: 'dd-link', onClick: () => (app.play('tap'), go()) }, h('span', { text: label }));
  const best = store.data.dynamite.best;
  const daily = store.roundUnderWay('daily');
  const dailyBest = store.dailyBest();
  // What the round is about, or how it stands: the score under way, else the best one so far.
  const standing = round
    ? h('div', { class: 'dd-house-line' }, h('span', { class: 'dd-kicker', text: `House ${round.card.length + 1} of ${HOUSES.length}` }), h('b', { text: hd.name }), h('span', { class: 'dd-house-obj' }, h('span', { text: `You are ${sayPar(toPar(round))}` })))
    : h(
        'div',
        { class: 'dd-house-line' },
        h('span', { class: 'dd-kicker', text: best ? (best.houses === HOUSES.length ? 'Best round' : `Furthest: ${best.houses} house${best.houses === 1 ? '' : 's'} down`) : 'One bag of dynamite' }),
        h('b', { text: best?.houses === HOUSES.length ? `${fmtPar(best.toPar)} for the street` : 'Drop the street' }),
        h('span', { class: 'dd-house-obj' }, h('span', { text: 'Every house you flatten pays its par in sticks.' })),
      );
  const placedLine = (): HTMLElement => {
    const rec = store.data.demolition.houses[hd.id];
    const close = rec?.openers[0];
    const news = rec?.aces.length ? 'Down in one. There may be another way.' : rec?.best ? `Down in ${rec.best}. It goes in one.` : close ? `Your best first shot got ${Math.floor(close.strain * 100)}% of the way.` : 'Find the shot that takes the lot.';
    return h('button', { class: 'dd-house-line', 'aria-label': 'All houses', onClick: () => (app.play('tap'), app.go('demolition-houses')) }, h('span', { class: 'dd-kicker', text: store.aces ? found(store.aces) : 'One perfect shot' }), h('b', { text: hd.name }), h('span', { class: 'dd-house-obj' }, h('span', { text: news })));
  };
  const panel = h(
    'section',
    { class: 'dd-title-panel' },
    placed ? placedLine() : !classic ? standing : h(
      'button',
      { class: 'dd-house-line', 'aria-label': 'The Street', onClick: () => (app.play('tap'), app.go('houses')) },
      h('span', { class: 'dd-kicker', text: done ? `The Street · ${store.streetStars} of ${HOUSES.length * 3} stars` : `House ${hd.number} of ${HOUSES.length}` }),
      h('b', { text: hd.name }),
      h('span', { class: 'dd-house-obj' }, h('span', { text: roofJob(hd) }), starRow(stars)),
    ),
    inv.length ? h('div', { class: 'dd-inv', 'aria-label': 'Special balls' }, ...inv.map((b) => h('span', { class: 'dd-inv-ball', title: BALLS[b].name }, h('span', { class: 'dd-swatch', html: ballSwatch(b, 22) }), h('b', { text: String(store.data.economy.inventory[b]) })))) : null,
    play,
    h(
      'nav',
      { class: 'dd-modes' },
      ...(classic
        ? [link('Daily Demo', () => app.go('golf', { id: `daily-${todayKey()}` })), link('Sandbox', () => app.go('golf', { id: 'sandbox' })), link('Challenges', () => app.go('challenges'))]
        : placed
          ? [link('Houses', () => app.go('demolition-houses'))]
          : [link(daily ? 'Daily · resume' : dailyBest ? `Daily · ${dailyBest.houses === DAILY_HOUSES ? fmtPar(dailyBest.toPar) : `${dailyBest.houses} of ${DAILY_HOUSES}`}` : 'Daily round', () => app.go('dynamite', { round: 'daily' })), link('The Street', () => app.go('dynamite-street'))]),
    ),
  );
  return titleShell(app, {
    world,
    mood: moodFor(hd.id),
    tagline: placed ? 'House in One' : classic ? 'Classic' : 'Dynamite Golf',
    back: () => app.go('practice'),
    settings: { from: placed ? 'house-in-one' : classic ? 'classic-golf' : 'dynamite-golf' },
    class: classic ? 'classic' : '',
    panel,
  });
}

/** House in One: every shot placed, and one that takes the lot. */
export const demolitionTitleScreen = (app: App): ScreenInstance => titleScreen(app, 'demolition');
/** Dynamite Golf: the launcher and its rounds. */
export const dynamiteTitleScreen = (app: App): ScreenInstance => titleScreen(app, 'dynamite');
/** Classic: the puzzle street, as it always was. */
export const golfTitleScreen = (app: App): ScreenInstance => titleScreen(app, 'classic');

// ------------------------------------------------------------------ houses

/** The placed game's houses: the score to beat on each, and the clubs it has come down in one with. */
export function demolitionHousesScreen(app: App): ScreenInstance {
  const store = app.golf;
  const row = (hd: HouseDef, i: number): HTMLElement => {
    const open = store.demOpen(hd.id);
    const rec = store.data.demolition.houses[hd.id];
    const d = demolitionDef(hd);
    const close = rec?.openers[0];
    const record = !open ? `Bring down ${(HOUSES[i - 1] as HouseDef).name} to open` : rec?.best ? `Best ${rec.best}, par ${d.par}` : close ? `Par ${d.par} · best first shot ${Math.floor(close.strain * 100)}%` : `Par ${d.par}`;
    return h(
      'li',
      {},
      h(
        'button',
        { class: `dd-row${open ? '' : ' locked'}${store.data.demolition.current === hd.id ? ' current' : ''}${rec?.best ? ' done' : ''}`, disabled: !open, 'aria-label': `House ${hd.number}, ${hd.name}. ${record}`, onClick: () => (app.play('select'), app.go('demolition', { id: hd.id })) },
        h('span', { class: 'dd-row-no', text: hd.number }),
        elevation(hd, open),
        h('span', { class: 'dd-row-main' }, h('b', { text: hd.name }), h('small', { class: 'dd-row-record', text: record })),
        h('span', { class: 'dd-row-side' }, open ? acesRow(hd, rec?.aces ?? []) : h('span', { class: 'icon', html: ICON.lock })),
      ),
    );
  };
  const el = h(
    'main',
    { class: 'screen dd dd-page' },
    pageHead(app, 'Houses', () => app.go('house-in-one')),
    h('p', { class: 'dd-page-lede', text: 'Every one of these comes down in one shot. Most of them more than one way.' }),
    store.aces ? h('p', { class: 'dd-page-tally', text: found(store.aces) }) : null,
    h('ol', { class: 'dd-rows' }, ...HOUSES.map(row)),
  );
  return { el };
}

/** Dynamite Golf's street: the same ten houses, with their own stars and records. */
export function dynamiteStreetScreen(app: App): ScreenInstance {
  const store = app.golf;
  const row = (hd: HouseDef, i: number): HTMLElement => {
    const open = store.dynOpen(hd.id);
    const rec = store.data.dynamite.houses[hd.id];
    const d = dynamiteDef(hd);
    const current = store.data.dynamite.current === hd.id;
    const record = [`${d.throws} throws, par ${d.par}`, rec?.stars ? starLabel(rec.stars, d.par) : 'Not cleared', rec?.bestIn ? `best ${rec.bestIn}` : '', rec && rec.bestStreak >= 3 ? `best streak ${rec.bestStreak}` : ''].filter(Boolean).join(' · ');
    return h(
      'li',
      {},
      h(
        'button',
        { class: `dd-row${open ? '' : ' locked'}${current ? ' current' : ''}${rec?.done ? ' done' : ''}`, disabled: !open, 'aria-label': `House ${hd.number}, ${hd.name}, ${open ? `${dynamiteJob(hd)}. ${record}` : 'Locked'}`, onClick: () => (app.play('select'), app.go('dynamite', { id: hd.id })) },
        h('span', { class: 'dd-row-no', text: hd.number }),
        elevation(hd, open),
        h('span', { class: 'dd-row-main' }, h('b', { text: hd.name }), open ? h('small', { class: 'dd-row-status', text: dynamiteJob(hd) }) : h('small', { text: i > 0 ? `Clear ${(HOUSES[i - 1] as HouseDef).name} to open` : '' }), open ? h('small', { class: 'dd-row-record', text: record }) : null),
        h('span', { class: 'dd-row-side' }, rec?.done ? h('span', { class: 'dd-tick', html: ICON.check }) : !open ? h('span', { class: 'icon', html: ICON.lock }) : null),
      ),
    );
  };
  const el = h(
    'main',
    { class: 'screen dd dd-page' },
    pageHead(app, 'The Street', () => app.go('dynamite-golf')),
    h('p', { class: 'dd-page-lede', text: 'One house at a time, on its own budget of throws. Fewer throws earn more stars. Clearing a house here or in a round opens the next.' }),
    store.dynStars ? h('p', { class: 'dd-page-tally', text: `${store.dynStars} of ${HOUSES.length * 3} stars${store.dynDone ? ' · every house down' : ''}` }) : null,
    h('ol', { class: 'dd-rows' }, ...HOUSES.map(row)),
  );
  return { el };
}

export function golfHousesScreen(app: App): ScreenInstance {
  const store = app.golf;
  const row = (hd: HouseDef, i: number): HTMLElement => {
    const open = store.houseOpen(hd.id);
    const rec = store.data.campaign.houses[hd.id];
    const current = store.data.campaign.current === hd.id;
    const best = rec?.bestIn ? `best ${rec.bestIn}` : '';
    const chain = rec && rec.bestChain >= 5 ? `best chain ${rec.bestChain}` : '';
    const record = [`${hd.shots} shots, par ${hd.par}`, rec?.stars ? starLabel(rec.stars, hd.par) : 'Not cleared', best, chain].filter(Boolean).join(' · ');
    const status = !open ? 'Locked' : `${roofJob(hd)}. ${record}`;
    const found = (rec?.found.length ?? 0);
    return h(
      'li',
      {},
      h(
        'button',
        { class: `dd-row${open ? '' : ' locked'}${current ? ' current' : ''}${rec?.done ? ' done' : ''}`, disabled: !open, 'aria-label': `House ${hd.number}, ${hd.name}, ${status}`, onClick: () => (app.play('select'), app.go('golf', { id: hd.id })) },
        h('span', { class: 'dd-row-no', text: hd.number }),
        elevation(hd, open),
        h('span', { class: 'dd-row-main' }, h('b', { text: hd.name }), h('small', { text: open ? `${found} of ${hd.hidden} hidden balls found` : i > 0 ? `Clear ${(HOUSES[i - 1] as HouseDef).name} to open` : '' }), open ? h('small', { class: 'dd-row-status', text: roofJob(hd) }) : null, open ? h('small', { class: 'dd-row-record', text: record }) : null),
        h('span', { class: 'dd-row-side' }, rec?.done ? h('span', { class: 'dd-tick', html: ICON.check }) : !open ? h('span', { class: 'icon', html: ICON.lock }) : null),
      ),
    );
  };
  const el = h('main', { class: 'screen dd dd-page' }, pageHead(app, 'The Street'), h('p', { class: 'dd-page-lede', text: 'Each house is bigger than the last. Bring its roof down inside the shot budget to open the next; fewer shots earn more stars. Every attempt starts on a standing house.' }), store.streetStars ? h('p', { class: 'dd-page-tally', text: `${store.streetStars} of ${HOUSES.length * 3} stars${store.streetDone ? ' · every house down' : ''}` }) : null, h('ol', { class: 'dd-rows' }, ...HOUSES.map(row)));
  return { el };
}

// -------------------------------------------------------------- challenges

export function golfChallengesScreen(app: App): ScreenInstance {
  const store = app.golf;
  const card = (l: LevelDef, i: number): HTMLElement => {
    const open = store.isOpen(l);
    const prev = CAMPAIGN[i - 1];
    const rec = store.peek(l);
    const intro = l.introduces && l.introduces in BALLS ? (l.introduces as BallId) : null;
    return h(
      'li',
      {},
      h(
        'button',
        { class: `dd-row${open ? '' : ' locked'}`, disabled: !open, 'aria-label': `${l.number} ${l.title}${open ? '' : ', locked'}`, onClick: () => (app.play('select'), app.go('golf', { id: l.id })) },
        h('span', { class: 'dd-row-no', text: l.number }),
        h('span', { class: 'dd-row-main' }, h('b', { text: l.title }), h('small', { text: l.objectives.map(objectiveText).join(' · ') || l.blurb }), h('small', { class: 'dd-row-status', text: rec?.completions ? `Best ${rec.bestShots} shot${rec.bestShots === 1 ? '' : 's'} · par ${l.par}` : open ? `${l.shots} shots · par ${l.par}` : `Finish ${prev?.title ?? ''} to open` })),
        h('span', { class: 'dd-row-side' }, intro ? h('span', { class: 'dd-swatch', html: ballSwatch(intro, 20) }) : null, open ? starRow(rec?.bestStars ?? 0) : h('span', { class: 'icon', html: ICON.lock })),
      ),
    );
  };
  const mode = (l: LevelDef, key: string, best: string): HTMLElement => {
    const open = modeOpen(store, key);
    return h(
      'li',
      {},
      h(
        'button',
        { class: `dd-row${open ? '' : ' locked'}`, onClick: () => (open ? (app.play('select'), app.go('golf', { id: l.id })) : app.toast(MODE_UNLOCK[key]?.label ?? '')) },
        h('span', { class: 'dd-row-no', text: l.number }),
        h('span', { class: 'dd-row-main' }, h('b', { text: l.title }), h('small', { text: open ? l.blurb : (MODE_UNLOCK[key]?.label ?? '') }), best ? h('small', { class: 'dd-row-status', text: best }) : null),
        h('span', { class: 'dd-row-side' }, open ? null : h('span', { class: 'icon', html: ICON.lock })),
      ),
    );
  };
  const sa = store.peek(SCORE_ATTACK);
  const el = h(
    'main',
    { class: 'screen dd dd-page' },
    pageHead(app, 'Challenges'),
    h('p', { class: 'dd-page-lede', text: 'Set puzzles with a shot limit. Three stars at or under par. Nothing here changes your houses.' }),
    h('h3', { class: 'dd-section', text: 'Trick shots' }),
    h('ol', { class: 'dd-rows' }, ...CAMPAIGN.map(card)),
    h('h3', { class: 'dd-section', text: 'Precision' }),
    h('ul', { class: 'dd-rows' }, ...PRECISION.map((p) => mode(p, 'precision', store.peek(p)?.completions ? `Best ${store.peek(p)?.bestShots} shots, par ${p.par}` : `Par ${p.par}`))),
    h('h3', { class: 'dd-section', text: 'Score Attack' }),
    h('ul', { class: 'dd-rows' }, mode(SCORE_ATTACK, 'score', sa?.bestScore ? `Best ${sa.bestScore.toLocaleString('en-US')}` : 'Bronze, silver and gold')),
  );
  return { el };
}

/** Kept for old links: the levels page is now Challenges. */
export const golfLevelsScreen = golfChallengesScreen;

// ---------------------------------------------------------------- settings

export function golfSettingsScreen(app: App, params: Record<string, string> = {}): ScreenInstance {
  const save = app.save;
  const home: ScreenName = params.from === 'classic-golf' || params.from === 'house-in-one' || params.from === 'dynamite-golf' ? params.from : 'title';
  const toggle = (label: string, note: string, key: 'sound' | 'haptics' | 'reducedMotion'): HTMLElement => {
    const btn = h('button', {
      class: `toggle${save.settings[key] ? ' on' : ''}`,
      role: 'switch',
      'aria-checked': String(save.settings[key]),
      'aria-label': label,
      onClick: () => {
        save.settings[key] = !save.settings[key];
        app.persist();
        app.applySettings();
        btn.classList.toggle('on', save.settings[key]);
        btn.setAttribute('aria-checked', String(save.settings[key]));
        app.play('tap');
      },
    });
    return h('div', { class: 'setting-row' }, h('div', {}, h('b', { text: label }), h('small', { text: note })), btn);
  };
  const el = h(
    'main',
    { class: 'screen dd dd-page' },
    pageHead(app, 'Settings', () => app.go(home)),
    h(
      'section',
      { class: 'dd-panel' },
      toggle('Sound', 'Bricks, glass, snapping supports and collapses.', 'sound'),
      toggle('Vibration', 'Short buzzes on seam shots, supports and collapses, where the device supports it.', 'haptics'),
      toggle('Reduce motion', 'No camera shake, slow motion, hit-stop, flashes or collapse camera. On the courses the beat shows as the band brightening, and the caddie’s spot glows steady instead of pulsing.', 'reducedMotion'),
    ),
    h(
      'section',
      { class: 'dd-panel' },
      h('h3', { text: 'How a hole works' }),
      h('p', { text: 'Every house is a hole. Every swing is a stroke. Bring the whole house down in as few as you can: once enough of it has gone the rest lets go, and the ball drops. Whatever you knocked out stays knocked out for the next stroke.' }),
      h('p', { text: 'Par is what a good player takes. At double par you pick up and walk to the next one. Rounds are saved as you go, in the middle of a hole too.' }),
      h('p', { text: 'Cracks run the height of a wall: break one anywhere and the whole line goes. Gas bottles set each other off, and a red sign on the wall means there is one behind it. Walls hold each other up at the corners, so a wall that loses its corners leans, and then it goes over and takes its neighbours with it. A ball through a window can do more than one at the brick.' }),
    ),
    h(
      'section',
      { class: 'dd-panel' },
      h('h3', { text: 'The swing' }),
      h('p', { text: 'Touch the spot you want to hit, then pull back. The further you pull, the harder the shot: a full pull at a low brick is a flat drive, a soft one a lob. Touch a window or a hole and the ball goes through it. Let go before the ring starts to fill to just move your aim.' }),
      h('p', { text: 'While you hold the pull, a pulse closes in on the yellow band round the ring, once a beat. Let go as it reaches the band for a pure strike: true to your spot, and a little harder. Let go early and the ball hooks left, late and it slices right, by as much as you missed.' }),
      h('p', { text: 'The flag on the range and the readout under Caddie show the wind. The aim does not allow for it: aim off into it.' }),
      h('p', { text: 'Keyboard: arrows move the aim (Shift for fine), W and S set power, hold Space and let go on the beat to shoot, X inspects, C asks the caddie, Escape pauses.' }),
    ),
    h(
      'section',
      { class: 'dd-panel' },
      h('h3', { text: 'The caddie' }),
      h('p', { text: 'The caddie only speaks up when you ask. On the Short Course you get a spot to hit, lit in yellow. Everywhere else you get told where to look and what the wind is doing, and the shot is yours to find.' }),
      h('p', { text: 'Inspect colours the house by the load each part carries, deep red at its limit. On the Short Course it also shows what your shot knocks out and what is expected to fall (teal), and what could follow if a gas bottle goes (light teal).' }),
    ),
    h(
      'section',
      { class: 'dd-panel' },
      h('h3', { text: 'On the practice ground' }),
      h('p', { text: 'Classic: ten houses, and only the roof has to come down. Special balls hide in the brickwork, keys 1 to 6 pick one, and further down the street the caddie judges the shot you line up instead of naming one.' }),
      h('p', { text: `Dynamite Golf: a launcher lobs a stick toward the house and its shadow runs to a ring on the lawn. Swing as the two meet and the ball drives it in. A tap is timing alone; a flick picks the line and the power. A round is ten houses on one bag of ${BAG.street} sticks, and every house you flatten pays its par back in.` }),
    ),
    h(
      'section',
      { class: 'dd-panel' },
      h('h3', { text: 'House in One' }),
      h('p', { text: 'Drag anywhere on the house to move the mark. It moves with your thumb rather than under it, and slowly when you move slowly. A tap puts it straight there. Then pull back on the lawn: the further, the harder. Pull to one side and the ball swings out and comes in at an angle. Let go to hit it, or push back up to call it off.' }),
      h('p', { text: 'Blast punches in and goes off: the harder it is hit, the deeper it gets, and windows cost it less than walls. Drill goes straight through everything it is lined up with and leaves the brick round the hole cracked. Sweep cuts along the wall and pays only for brick, so openings carry it further. New brick, the grey kind, stops a sweep and slows the rest.' }),
      h('p', { text: 'A house stands on its legs: the walls and piers of the ground floor. The bar fills as they are taken, and when what is left cannot carry the weight, all of it goes. Legs taken from one side count for more than the same taken evenly, because the weight tips onto what remains. A floor that gives way drops everything above it on the floor below.' }),
      h('p', { text: 'Read colours each leg by how much the house would miss it, and shows where the gas is. The numbers chalked on the wall are your best first shots: tap one to play it again. The same shot always does the same thing.' }),
      h('p', { text: 'Keyboard: arrows move the mark (Shift for fine), W and S set power, A and D the bend, 1 to 3 pick a club, Space hits it, X reads, R starts again, Escape pauses.' }),
    ),
    h(
      'section',
      { class: 'dd-panel' },
      h(
        'div',
        { class: 'setting-row' },
        h('div', {}, h('b', { text: 'Reset progress' }), h('small', { text: 'Clears your scorecards, bests, practice games and daily scores on this device.' })),
        h('button', {
          class: 'btn danger sm',
          text: 'Reset',
          onClick: () => {
            const s = sheet(
              h(
                'div',
                { class: 'sheet-body dd dd-sheet' },
                h('h2', { text: 'Reset everything?' }),
                h('p', { class: 'dd-lede', text: 'Your cards, bests, stars and rounds under way go. This cannot be undone.' }),
                h(
                  'div',
                  { class: 'sheet-actions stack' },
                  h('button', { class: 'btn ghost', text: 'Keep my progress', onClick: () => s.close() }),
                  h('button', {
                    class: 'btn danger',
                    text: 'Reset progress',
                    onClick: () => {
                      s.close();
                      app.golf.reset();
                      app.toast('Progress reset.');
                      app.go(home);
                    },
                  }),
                ),
              ),
            );
          },
        }),
      ),
    ),
    h('p', { class: 'dd-foot', text: 'Progress is saved on this device. Add FORE MAN to your Home Screen for full screen play.' }),
  );
  return { el };
}
