import type { App, ScreenInstance } from '../../app';
import { h } from '../../ui/dom';
import { ICON } from '../../ui/icons';
import { sheet } from '../../ui/screens/common';
import { moodFor } from '../../foreman/render/mood';
import { CLUB_NAMES, demolitionDef, demolitionSetup, demolitionStars, standing, type Opener } from '../game/demolition';
import { HOUSES, getHouse, type HouseDef } from '../game/houses';
import { scoreWord } from '../game/round';
import { pickTarget } from '../game/solve';
import { DynamiteView } from '../render/dynamite';
import { CLUB_BALL, GolfRenderer, type ViewState } from '../render/scene';
import { ShotGuide } from '../render/shot-guide';
import { COACHED_SHOTS } from '../save';
import { Attempt, type AttemptEvent } from '../sim/attempt';
import { rangeFor } from '../sim/dynamite';
import { MATERIALS } from '../sim/materials';
import { clamp } from '../sim/math';
import type { Part } from '../sim/parts';
import { CLUBS, type ClubId, type Swing } from '../sim/shot';
import { DT, type SimEvent } from '../sim/world';
import { createJuice, starRow } from './hud';
import { CLUB_ICON, DM_ICON, GICON } from './icons';

/**
 * The placed game. The house stands there and waits. Drag on it to put the mark where you want it
 * (the mark moves with the thumb, not under it), then pull back anywhere on the lawn: how far is the
 * power, which side is the bend, and letting go is the shot. Three clubs, three shapes of damage.
 *
 * The attempt (sim/attempt.ts) owns the rules. This file reads it, draws the HUD and plays the
 * feedback. Nothing is timed: the thinking is the game.
 */

/** Below this share of the screen a touch is a swing; above it, it moves the mark. */
const LAWN = 0.635;
/** A pull shorter than this (px) is let go without a shot. */
const SLACK = 16;
/** A full pull, and a full bend (px). */
const PULL = 138;
const BEND = 112;
/** Sideways wander that is only a thumb being a thumb (px). */
const TRUE = 13;
const SOUND_BUDGET = 7;
const SLOW = 0.3;
/** Longest a falling house is watched before its score goes up (ms). */
const WATCH = 5200;

const LINES = {
  one: ['One. I counted twice.', 'You had one job and one shot.', 'Tell people about this one. I will.', 'Thirty years out here. Seen that maybe never.'],
  under: ['That will play.', 'Cleaner than the county does it.', 'It never saw the second one coming.'],
  par: ['Par. Nobody ever bought a round for par.', 'Down is down. There is a shorter way.'],
  over: ['It came down out of boredom.', 'We do not have to tell anybody how many that took.', 'The house put up a fight. You put up with it.'],
  close: ['One brick. It is standing on one brick.', 'Do not sneeze.', 'It wants to go. Let it.'],
  nothing: ['The house did not look up.', 'Find what it stands on. Then take that.', 'Those bricks were not holding much.'],
  air: ['Nothing but Texas.', 'The house thanks you.'],
} as const;

export function demolitionPlayScreen(app: App, params: Record<string, string>): ScreenInstance {
  const store = app.golf;
  const asked = getHouse(params.id ?? '');
  const house: HouseDef = asked && store.demOpen(asked.id) ? asked : store.demHouse;
  const def = demolitionDef(house);
  store.demEnter(house);
  const calm = (): boolean => app.reducedMotion;
  const setup = demolitionSetup(house);
  let attempt = new Attempt(setup);

  const canvas = h('canvas', { class: 'golf-canvas', tabindex: '0', 'aria-label': 'The house and the tee. Arrows move the mark, W and S set the power, A and D the bend, 1 to 3 pick a club, Space hits the shot.' });
  const renderer = new GolfRenderer(canvas, attempt.world, { lowPower: (navigator.hardwareConcurrency ?? 8) <= 4, reducedMotion: app.reducedMotion, mood: moodFor(house.id) });
  const range = rangeFor(attempt.world.info, attempt.world.info.interior.maxZ + 0.3);
  const blasts = new DynamiteView(renderer, attempt.world, range, true);
  const guide = new ShotGuide(renderer);

  // ------------------------------------------------------------- state

  let club: ClubId = 'blast';
  /** Where the shot is aimed, and the swing the guide shows until the thumb says otherwise. */
  let mark = { x: attempt.world.info.W * 0.18, y: 1.7, z: attempt.world.info.interior.maxZ + 0.3 };
  let power = 0.8;
  let bend = 0;
  /** The last pull, as an offset from where the thumb came down: ghosted so it can be matched, or bettered. */
  let lastPull: { x: number; y: number } | null = null;
  type Touch = { id: number; x0: number; y0: number; x: number; y: number; t: number; kind: 'aim' | 'pull'; cx: number; cy: number; moved: boolean; full: number };
  let touch: Touch | null = null;
  let reading = false;
  let paused = false;
  let modal = false;
  let held = false;
  let hitStop = 0;
  let slowmo = 0;
  let slowRate = SLOW;
  let guideStale = true;
  let swingT = 0;
  let downAt = 0;
  let done: (() => void) | null = null;
  /** This shot: what it was, how the house stood before it, and what it set off. */
  let shot: { swing: Swing; before: number; hit: boolean; gas: number } | null = null;
  let quips = HOUSES.indexOf(house) + store.demRec(house.id).tries;
  const line = (k: keyof typeof LINES): string => LINES[k][quips++ % LINES[k].length] as string;

  // --------------------------------------------------------------- HUD

  const icon = (html: string, label: string, onClick: () => void): HTMLElement => h('button', { class: 'dd-icon', 'aria-label': label, html, onClick });
  const pauseBtn = icon(ICON.pause, 'Pause', () => openPause());
  const shotEl = h('span', { class: 'dd-down' });
  const wordEl = h('b', { class: 'dd-obj-count' });
  const storeys = attempt.world.info.storeys;
  // One bar a storey, stacked as the storeys are: the bottom one is the house.
  const floors = Array.from({ length: storeys }, () => h('i'));
  const meter = h('div', { class: 'dm-floors', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, ...floors.map((f, k) => h('span', { class: k === 0 ? 'ground' : '' }, f)).reverse());
  const rec = store.demRec(house.id);
  const card = h('div', { class: 'dd-card' }, h('div', { class: 'dd-hud-title' }, h('span', { class: 'dd-no', text: house.number }), h('b', { text: house.name }), shotEl), h('div', { class: 'dd-obj' }, h('span', { class: 'dd-obj-text', text: `Par ${def.par}${rec.best ? ` · best ${rec.best}` : ''}` }), wordEl), meter);
  const tool = (html: string, label: string, aria: string, onClick: () => void): HTMLButtonElement => h('button', { class: 'dd-tool', 'aria-label': aria, onClick }, h('span', { class: 'icon', html }), h('span', { class: 'dd-tool-label', text: label }));
  const readBtn = tool(DM_ICON.read, 'Read', 'Read the house: show what is holding it up', () => setReading(!reading));
  readBtn.setAttribute('aria-pressed', 'false');
  const againBtn = tool(GICON.restart, 'Again', 'Start this house again', () => restart());
  const top = h('header', { class: 'dd-top' }, pauseBtn, card, h('div', { class: 'dd-tools' }, readBtn, againBtn));

  const caption = h('p', { class: 'dd-caption', 'aria-live': 'polite' });
  const clubBtns = CLUBS.map((c) => h('button', { class: 'dm-club', role: 'radio', 'aria-checked': 'false', 'aria-label': `${CLUB_NAMES[c]}: ${CLUB_SAYS[c]}`, onClick: () => setClub(c) }, h('span', { class: 'icon', html: CLUB_ICON[c] }), h('span', { text: CLUB_NAMES[c] })));
  const clubs = h('div', { class: 'dm-clubs', role: 'radiogroup', 'aria-label': 'Club' }, ...clubBtns);
  const hitBtn = h('button', { class: 'dd-sr', text: 'Hit the shot', onClick: () => hit() });
  const legend = h('div', { class: 'dm-legend hidden' }, h('span', { text: 'Along for the ride' }), h('i', { class: 'dd-legend-ramp' }), h('span', { text: 'Holding it up' }));
  const bottom = h('div', { class: 'dd-bottom' }, caption, legend, hitBtn, clubs);

  const coach = h('ol', { class: 'dy-coach dm-coach hidden', 'aria-label': 'How to play' }, h('li', { text: 'Drag to move the mark', 'data-n': '1' }), h('li', { text: 'Pull back down here, let go', 'data-n': '2' }), h('li', { text: 'Pull to one side to bend it', 'data-n': '3' }));

  const SVGNS = 'http://www.w3.org/2000/svg';
  const svgEl = (tag: string, cls: string, attrs: Record<string, string | number> = {}): SVGElement => {
    const n = document.createElementNS(SVGNS, tag);
    n.setAttribute('class', cls);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    return n;
  };
  const RING = 34;
  const LEN = 2 * Math.PI * RING;
  const svg = svgEl('svg', 'dd-pull dm-pull', { 'aria-hidden': 'true' });
  const ghost = svgEl('circle', 'dm-ghost', { r: 15 });
  const band = svgEl('line', 'dd-band');
  const ringBack = svgEl('circle', 'dd-ring-back', { r: RING });
  const ring = svgEl('circle', 'dd-ring', { r: RING, 'stroke-dasharray': LEN });
  const knob = svgEl('circle', 'dd-knob', { r: 17 });
  const label = svgEl('text', 'dd-pull-label');
  svg.append(ghost, band, ringBack, ring, knob, label);

  const readout = h('div', { class: 'dd-strike', role: 'status' });
  const chalk = h('div', { class: 'dm-chalk', 'aria-hidden': 'true' });
  const el = h('main', { class: 'screen golf-play dd dm' }, canvas, svg, chalk, readout, coach, top, bottom);
  const { shout, flash, rattle, confetti } = createJuice(el, calm);

  let captionTimer = 0;
  const say = (text: string, ms = 2800): void => {
    caption.textContent = text;
    caption.classList.add('show');
    window.clearTimeout(captionTimer);
    captionTimer = window.setTimeout(() => caption.classList.remove('show'), ms);
  };

  let readTimer = 0;
  const showReadout = (word: string, sub: string, tone: 'pure' | 'plain'): void => {
    readout.replaceChildren(h('b', { text: word }), sub ? h('span', { class: 'dd-strike-sub', text: sub }) : '');
    readout.className = `dd-strike dm-readout ${tone}`;
    void readout.offsetWidth;
    readout.classList.add('show');
    window.clearTimeout(readTimer);
    readTimer = window.setTimeout(() => readout.classList.remove('show'), 1700);
  };

  const pct = (): number => Math.floor(attempt.strain * 100);
  let shownMeter = '';
  let tickStep = 0;
  const renderMeter = (): void => {
    const s = floors.map((_, k) => (attempt.gone.has(k) ? 2 : clamp(attempt.strainOf(k), 0, 1)));
    const key = s.map((v) => v.toFixed(3)).join();
    if (key === shownMeter) return;
    shownMeter = key;
    floors.forEach((f, k) => {
      const v = s[k] as number;
      f.style.transform = `scaleX(${Math.min(1, v)})`;
      f.classList.toggle('hot', v >= 0.8);
      (f.parentElement as HTMLElement).classList.toggle('gone', v === 2);
    });
    wordEl.textContent = attempt.down ? 'Down' : `${standing(attempt.strain)} ${pct()}%`;
    meter.setAttribute('aria-valuenow', String(pct()));
    meter.setAttribute('aria-label', attempt.down ? 'The house is down' : `${standing(attempt.strain)}: ${pct()}% of the way to coming down`);
    const step = Math.floor(pct() / 8);
    if (step > tickStep) app.play('jobTick', attempt.strain);
    tickStep = step;
  };
  const renderCard = (): void => {
    const n = attempt.shots + (attempt.busy || attempt.down ? 0 : 1);
    shotEl.textContent = attempt.down ? `In ${attempt.shots}` : `Shot ${n}`;
    shotEl.classList.toggle('last', n > def.par);
  };

  const setClub = (c: ClubId): void => {
    if (c !== club) app.play('select');
    club = c;
    clubBtns.forEach((b, i) => {
      const on = CLUBS[i] === c;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    });
    guideStale = true;
    say(CLUB_SAYS[c], 2200);
  };
  /** What each leg is worth, worked out once a shot: only the player who asks for it pays for it. */
  let worthAt: { of: Attempt; shots: number; map: Float32Array } | null = null;
  const worth = (): Float32Array => {
    if (worthAt?.of !== attempt || worthAt.shots !== attempt.shots) worthAt = { of: attempt, shots: attempt.shots, map: attempt.legs.worth() };
    return worthAt.map;
  };
  const setReading = (on: boolean): void => {
    if (on === reading) return;
    app.play('inspect');
    reading = on;
    readBtn.classList.toggle('on', on);
    readBtn.setAttribute('aria-pressed', String(on));
    legend.classList.toggle('hidden', !on);
    chalked = '';
  };

  // --------------------------------------------------- marks on the house

  /**
   * On the tee, the best first shots so far are chalked on the wall with how far they got. In a read,
   * the gas bottles are marked instead. A tap on a chalked shot takes it out of the book to play again.
   */
  let chalked = '';
  let chips: Array<{ node: HTMLElement; at: { x: number; y: number; z: number }; shot?: Opener; x: number; y: number }> = [];
  const renderChalk = (): void => {
    const w = attempt.world;
    const quiet = !attempt.busy && !attempt.down;
    const book = quiet && !reading && attempt.shots === 0 ? store.demRec(house.id).openers : [];
    const gas = quiet && reading ? w.parts.filter((p) => p.volatile && p.state === 0) : [];
    const key = `${reading}${quiet}${attempt.shots}:${book.map((o) => `${o.club}${o.mark.x.toFixed(2)}${o.strain}`).join()}:${gas.map((p) => p.id).join()}`;
    if (key !== chalked) {
      chalked = key;
      chips = [
        ...book.map((o) => ({ node: h('span', { class: `dm-chip${o.strain >= 1 ? ' one' : ''}` }, h('span', { class: 'icon', html: CLUB_ICON[o.club] }), h('b', { text: o.strain >= 1 ? '1' : String(Math.floor(o.strain * 100)) })), at: o.mark, shot: o, x: 0, y: 0 })),
        ...gas.map((p) => ({ node: h('span', { class: 'dm-chip gas' }, h('b', { text: 'Gas' })), at: { x: p.x, y: p.y, z: p.z }, x: 0, y: 0 })),
      ];
      chalk.replaceChildren(...chips.map((c) => c.node));
    }
    for (const c of chips) {
      const p = renderer.project(c.at.x, c.at.y, c.at.z);
      if (!p) continue;
      c.x = p.x;
      c.y = p.y;
      c.node.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%)`;
    }
  };

  // ------------------------------------------------------------ aiming

  const blocked = (): boolean => paused || modal || held || attempt.down;
  const swing = (): Swing => ({ club, mark, power, bend });

  /** Puts the mark on whatever is under a point of the screen, if that is the house or the air beside it. */
  const aimAt = (sx: number, sy: number): void => {
    const p = pickTarget(attempt.world, renderer.ray(sx, sy));
    if (!p || p.z > 6 || p.y < 0.3) return;
    if (Math.hypot(p.x - mark.x, p.y - mark.y, p.z - mark.z) < 0.004) return;
    mark = p;
    guideStale = true;
  };
  const nudge = (dx: number, dy: number): void => {
    const p = renderer.project(mark.x, mark.y, mark.z);
    if (p) aimAt(p.x + dx, p.y + dy);
  };

  const readPull = (t: Touch): void => {
    const dx = t.x - t.x0;
    const dy = t.y - t.y0;
    const was = { power, bend };
    power = clamp((dy - SLACK) / (t.full - SLACK), 0, 1);
    bend = clamp((Math.sign(dx) * Math.max(0, Math.abs(dx) - TRUE)) / (BEND - TRUE), -1, 1);
    if (power !== was.power || bend !== was.bend) guideStale = true;
    // The pull has a grain: a tick every tenth, a knock at the top, and one as the line comes true.
    const step = Math.floor(power * 10);
    if (step !== Math.floor(was.power * 10)) {
      app.play('tick', 0.35 + power * 0.5);
      app.buzz(step === 10 ? 18 : 4);
    }
    if (bend === 0 && was.bend !== 0) app.buzz(8);
  };
  const live = (t: Touch): boolean => t.y - t.y0 > SLACK;

  const drawPull = (): void => {
    if (!touch || touch.kind !== 'pull') return;
    const { x0, y0, x, y } = touch;
    const r = canvas.getBoundingClientRect();
    const ox = x0 - r.left;
    const oy = y0 - r.top;
    const on = live(touch);
    for (const n of [ringBack, ring]) {
      n.setAttribute('cx', String(ox));
      n.setAttribute('cy', String(oy));
    }
    ring.setAttribute('stroke-dashoffset', String(LEN * (1 - (on ? power : 0))));
    band.setAttribute('x1', String(ox));
    band.setAttribute('y1', String(oy));
    band.setAttribute('x2', String(x - r.left));
    band.setAttribute('y2', String(y - r.top));
    knob.setAttribute('cx', String(x - r.left));
    knob.setAttribute('cy', String(y - r.top));
    label.setAttribute('x', String(ox));
    label.setAttribute('y', String(oy - RING - 14));
    label.textContent = !on ? 'Pull back' : `${Math.round(power * 100)}%${bend ? ` · bends ${bend > 0 ? 'right' : 'left'} ${Math.round(Math.abs(bend) * 100)}` : ''}`;
    ghost.setAttribute('visibility', lastPull ? 'visible' : 'hidden');
    if (lastPull) {
      ghost.setAttribute('cx', String(ox + lastPull.x));
      ghost.setAttribute('cy', String(oy + SLACK + lastPull.y * (touch.full - SLACK)));
    }
    svg.classList.toggle('cancel', !on);
    svg.classList.toggle('max', power >= 1);
  };
  const pullFor = (s: Swing): { x: number; y: number } => ({ x: s.bend === 0 ? 0 : Math.sign(s.bend) * (TRUE + Math.abs(s.bend) * (BEND - TRUE)), y: s.power });

  const endTouch = (): void => {
    touch = null;
    svg.classList.remove('on', 'cancel', 'max');
    el.classList.remove('pulling', 'aiming');
  };

  canvas.addEventListener('pointerdown', (ev) => {
    if (touch || blocked()) return;
    const r = canvas.getBoundingClientRect();
    const x = ev.clientX;
    const y = ev.clientY;
    const pull = y - r.top > r.height * LAWN;
    if (pull && attempt.busy) return say('Let it settle first.', 1200);
    canvas.setPointerCapture(ev.pointerId);
    const p = renderer.project(mark.x, mark.y, mark.z) ?? { x: r.width / 2, y: r.height * 0.4 };
    // Low on the screen there is less room to pull: a full pull is what there is.
    const full = clamp(r.bottom - 14 - y, 84, PULL);
    touch = { id: ev.pointerId, x0: x, y0: y, x, y, t: ev.timeStamp, kind: pull ? 'pull' : 'aim', cx: p.x, cy: p.y, moved: false, full };
    if (pull) {
      setReading(false);
      el.classList.add('pulling');
      svg.classList.add('on');
      readPull(touch);
      drawPull();
    } else el.classList.add('aiming');
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!touch || touch.id !== ev.pointerId) return;
    const dx = ev.clientX - touch.x;
    const dy = ev.clientY - touch.y;
    if (touch.kind === 'pull') {
      touch.x = ev.clientX;
      touch.y = ev.clientY;
      readPull(touch);
      drawPull();
      return;
    }
    if (!touch.moved && Math.hypot(ev.clientX - touch.x0, ev.clientY - touch.y0) < 7) return;
    if (!touch.moved) {
      touch.moved = true;
      touch.x = ev.clientX;
      touch.y = ev.clientY;
      return;
    }
    // Slow is fine, quick is coarse: the mark can cross the house in a flick and still be set to a brick.
    const speed = Math.hypot(dx, dy) / Math.max(1, ev.timeStamp - touch.t);
    const gain = clamp(0.55 + speed * 0.9, 0.55, 1.5);
    touch.t = ev.timeStamp;
    touch.x = ev.clientX;
    touch.y = ev.clientY;
    const info = attempt.world.info;
    const lo = renderer.project(-info.W / 2 - 1.2, info.ridgeY + 0.6, 0);
    const hi = renderer.project(info.W / 2 + 1.2, 0.35, 0);
    touch.cx = clamp(touch.cx + dx * gain, lo?.x ?? 0, hi?.x ?? renderer.width);
    touch.cy = clamp(touch.cy + dy * gain, lo?.y ?? 0, hi?.y ?? renderer.height);
    aimAt(touch.cx, touch.cy);
  });
  canvas.addEventListener('pointerup', (ev) => {
    if (!touch || touch.id !== ev.pointerId) return;
    const t = touch;
    endTouch();
    if (t.kind === 'pull') {
      if (live(t)) hit();
      return;
    }
    if (t.moved) return;
    // A tap: a chalked shot under it is taken out of the book, else the mark goes there.
    const r = canvas.getBoundingClientRect();
    const x = ev.clientX - r.left;
    const y = ev.clientY - r.top;
    const near = chips.filter((c) => c.shot && Math.hypot(c.x - x, c.y - y) < 26).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0]?.shot;
    app.play('place');
    if (near) recall(near);
    else aimAt(x, y);
  });
  canvas.addEventListener('pointercancel', (ev) => {
    if (touch && touch.id === ev.pointerId) endTouch();
  });

  /** Takes a shot out of the book: its club, its mark, and its pull ghosted under the thumb. */
  const recall = (o: Opener): void => {
    setClub(o.club);
    mark = { ...o.mark };
    power = o.power;
    bend = o.bend;
    lastPull = pullFor(o);
    guideStale = true;
    say(o.strain >= 1 ? 'That one brought it down. Match the ghost to do it again.' : `${Math.floor(o.strain * 100)}% with that one. The ghost is the pull. Better it.`, 3200);
  };

  const hit = (): void => {
    if (blocked() || attempt.busy) return;
    const s: Swing = { club, mark: { ...mark }, power, bend };
    if (!attempt.fire(s)) return;
    shot = { swing: s, before: attempt.strain, hit: false, gas: 0 };
    lastPull = pullFor(s);
    swingT = 0.4;
    setReading(false);
    guide.show(null, club, 1);
    readout.classList.remove('show');
    app.play('swing', 0.5 + s.power * 0.5);
    app.play('driverPing', 0.4 + s.power * 0.6);
    app.buzz(10);
    store.demCoached();
    renderCard();
  };

  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') return openPause();
    if (paused || modal) return;
    const step = ev.shiftKey ? 3 : 12;
    const k = ev.key.toLowerCase();
    const onButton = document.activeElement instanceof HTMLButtonElement;
    const keys: Record<string, () => void> = {
      arrowleft: () => nudge(-step, 0),
      arrowright: () => nudge(step, 0),
      arrowup: () => nudge(0, -step),
      arrowdown: () => nudge(0, step),
      w: () => ((power = clamp(power + 0.05, 0, 1)), (guideStale = true)),
      s: () => ((power = clamp(power - 0.05, 0, 1)), (guideStale = true)),
      a: () => ((bend = clamp(bend - 0.1, -1, 1)), (guideStale = true)),
      d: () => ((bend = clamp(bend + 0.1, -1, 1)), (guideStale = true)),
      1: () => setClub('blast'),
      2: () => setClub('drill'),
      3: () => setClub('sweep'),
      x: () => setReading(!reading),
      r: () => restart(),
      ' ': () => !ev.repeat && !onButton && hit(),
    };
    const act = keys[k];
    if (!act || (k === ' ' && onButton)) return;
    ev.preventDefault();
    act();
    if ('wsad'.includes(k)) say(`Power ${Math.round(power * 100)}%, ${bend ? `bend ${Math.round(Math.abs(bend) * 100)} ${bend > 0 ? 'right' : 'left'}` : 'straight'}`, 1200);
  };
  window.addEventListener('keydown', onKey);
  // Nothing on this screen scrolls or zooms: a pull must never turn into a page gesture.
  el.addEventListener('touchmove', (ev) => ev.cancelable && ev.preventDefault(), { passive: false });
  const stopGesture = (ev: Event): void => ev.preventDefault();
  document.addEventListener('gesturestart', stopGesture);

  // ------------------------------------------------------------ feedback

  const slow = (secs: number, rate: number): void => {
    if (calm()) return;
    slowmo = Math.max(slowmo, secs);
    slowRate = Math.min(slowRate, rate);
  };
  const stop = (secs: number): void => {
    if (!calm()) hitStop = Math.max(hitStop, secs);
  };
  const variant = (p: Part): 'wood' | 'steel' | 'concrete' | 'brick' => {
    const m = MATERIALS[p.mat].sound;
    return m === 'wood' ? 'wood' : m === 'steel' ? 'steel' : m === 'concrete' ? 'concrete' : 'brick';
  };

  /** What the world did this frame, heard and felt. */
  const feel = (events: SimEvent[]): void => {
    const P = attempt.world.parts;
    let budget = SOUND_BUDGET;
    const play = (...args: Parameters<App['play']>): void => {
      if (budget-- > 0) app.play(...args);
    };
    let glass = 0;
    let cuts = 0;
    for (const e of events) {
      switch (e.t) {
        case 'struck': {
          if (shot) shot.hit = true;
          const hard = clamp(e.speed / 34, 0.3, 1);
          const p = P[e.part] as Part;
          app.play(p.kind === 'glass' ? 'glass' : 'thwack', hard);
          if (p.kind !== 'glass') app.play('crack', hard, variant(p));
          app.buzz(Math.round(12 + hard * 22));
          renderer.punch(1 + hard * 2.4);
          stop(0.035 + hard * 0.05);
          break;
        }
        case 'bored':
          if (e.glass) {
            if (glass++ === 0) play('glass', 0.8);
          } else {
            play('crack', 0.9, variant(P[e.part] as Part));
            app.buzz(9);
          }
          break;
        case 'cut':
          if (cuts++ === 0) play('snap', 0.45);
          break;
        case 'spent':
          if (e.club === 'sweep') renderer.punch(1.6);
          else if (e.club === 'drill' && e.hit) app.play('clunk', 0.7);
          break;
        case 'blast':
          if (e.placed) {
            app.play('dynamite', e.inside ? 1.1 : 0.8);
            if (e.inside) app.play('rumble', 0.7);
            app.buzz([45, 25, 30]);
            flash('rgba(255,236,190,0.4)');
            rattle();
            renderer.punch(e.inside ? 3 : 1.8);
            stop(0.05);
            slow(0.35, 0.4);
          } else {
            if (shot) shot.gas++;
            app.play('detonate', 1, 'heavy');
            app.buzz(30);
            flash('rgba(255,170,70,0.3)');
            rattle(!!shot && shot.gas > 1);
            slow(0.45, 0.35);
            if (shot && shot.gas === 1) shout('GAS', 'hot', '', 'gas');
            else if (shot) shout(`GAS ×${shot.gas}`, 'gold', '', 'gas');
          }
          break;
        case 'break': {
          const p = P[e.part] as Part;
          const m = MATERIALS[p.mat].sound;
          if (m === 'glass' || m === 'ceramic') {
            if (glass++ === 0) play('glass', p.kind === 'glass' ? 0.9 : 0.55);
          } else if (p.kind === 'column' || p.kind === 'beam' || p.kind === 'lintel') play('snap', 0.8);
          else play('crack', 0.6, variant(p));
          break;
        }
        case 'ground':
          if (e.speed > 4) play('thump', Math.min(1, e.speed / 15));
          break;
        case 'creak':
          play('creak', 0.6);
          break;
        case 'collapse':
          play('rumble', Math.min(1, e.count / 60));
          app.buzz([20, 40, 20]);
          if (e.count > 30) rattle();
          break;
        case 'land':
          if (e.speed > 5) play('impact', Math.min(0.8, e.speed / 14));
          break;
      }
    }
  };

  const floorName = (k: number): string => (k === storeys - 1 ? 'TOP FLOOR' : 'MIDDLE FLOOR');
  const react = (events: AttemptEvent[]): void => {
    for (const e of events) {
      if (e.t === 'groan') {
        // The moment it is decided, held long enough to be felt.
        app.play('creak', 1);
        app.play('snap', 0.8);
        app.buzz([12, 60, 18, 50, 26]);
        slow(e.storey === 0 ? 1.7 : 0.7, 0.28);
      } else if (e.t === 'buckle') {
        app.play('rumble', 1);
        app.play('heavyLanding', 1);
        app.buzz([40, 30, 60]);
        renderer.punch(3);
        if (!calm()) renderer.fx.shake = Math.min(1, renderer.fx.shake + 0.5);
        if (e.storey > 0) shout(floorName(e.storey), 'hot', 'gone', 'floor');
      } else if (e.t === 'down') onDown();
      else if (e.t === 'rest') onRest(e.strain);
    }
  };

  const book = (strain: number): void => {
    if (shot && attempt.shots === 1) store.demOpened(house, { ...shot.swing, strain });
  };

  const onRest = (strain: number): void => {
    if (!shot || attempt.down) return;
    book(strain);
    const was = Math.floor(shot.before * 100);
    const now = Math.floor(strain * 100);
    renderCard();
    if (!shot.hit) {
      showReadout('Air', '', 'plain');
      say(line('air'));
    } else if (strain >= 0.8) {
      showReadout('Hanging on', `${now}%`, 'pure');
      app.play('creak', 0.9);
      app.buzz([10, 80, 10]);
      say(line('close'));
    } else if (now - was < 3) {
      showReadout('Nothing', `Still ${now}%`, 'plain');
      say(line('nothing'));
    } else showReadout(standing(strain), was ? `${now}%, up ${now - was}` : `${now}%`, 'plain');
    shot = null;
    guideStale = true;
  };

  // ------------------------------------------------------------- the end

  const onDown = (): void => {
    if (!shot) return;
    book(1);
    const shots = attempt.shots;
    const stars = demolitionStars(house, shots);
    const won = store.demDown(house, shots, shot.swing.club);
    const usedClub = shot.swing.club;
    renderCard();
    endTouch();
    downAt = performance.now();
    app.play('houseDown');
    app.buzz([30, 60, 30, 60, 40]);
    slow(0.8, 0.35);
    if (!calm()) renderer.fx.shake = 1;
    done = () => {
      const one = shots === 1;
      const word = one ? 'HOUSE IN ONE' : scoreWord(shots - def.par);
      const stamp = h('div', { class: `dd-stamp${shots < def.par ? ' gold' : ''}`, role: 'status' }, h('b', { text: word }), h('span', { text: one ? `${CLUB_NAMES[usedClub]}, ${Math.round(shot ? shot.swing.power * 100 : 100)}% power` : `${house.name} in ${shots}` }));
      el.append(stamp);
      el.classList.add('celebrate');
      app.play('total');
      if (one) {
        flash('rgba(255,214,102,0.6)');
        rattle(true);
        confetti(80);
        window.setTimeout(() => app.play('earned'), 650);
      } else if (stars === 3) confetti(50);
      stampTimer = window.setTimeout(() => {
        stamp.remove();
        el.classList.remove('celebrate');
        showResult(shots, stars, word, won);
      }, one ? 2300 : 1500);
    };
  };
  let stampTimer = 0;

  const showResult = (shots: number, stars: number, word: string, won: { best: boolean; ace: boolean; next: HouseDef | undefined }): void => {
    if (!el.isConnected || modal) return;
    modal = true;
    const aces = store.demRec(house.id).aces;
    const todo = def.ones.filter((c) => !aces.includes(c));
    const chase = shots > 1 ? (aces.length ? 'You have had it down in one. Do it again.' : 'It goes in one. Somewhere in that wall is the shot.') : todo.length ? `There is another way to do it in one: the ${CLUB_NAMES[todo[0] as ClubId].toLowerCase()}.` : 'Every way there is to do it in one, done.';
    const body = h(
      'div',
      { class: 'sheet-body dd dd-sheet dy-done' },
      h('p', { class: 'dd-kicker', text: `House ${house.number} · ${house.name}` }),
      h('h2', { text: word }),
      starRow(stars),
      h('p', { class: 'dd-quote', text: line(shots === 1 ? 'one' : stars === 3 ? 'under' : stars === 2 ? 'par' : 'over') }),
      h('p', { class: 'dd-lede', text: `Down in ${shots}, par ${def.par}.${won.best && shots > 1 ? ' Your best here.' : ''} ${chase}` }),
      acesRow(house, aces),
    );
    const again = h('button', { class: `btn ${won.next ? 'ghost' : 'primary lg'}`, text: 'Same house again', onClick: () => (s.close(), restart()) });
    const actions = h('div', { class: 'sheet-actions stack' }, won.next ? h('button', { class: 'btn primary lg', onClick: () => (s.close(), app.go('demolition', { id: (won.next as HouseDef).id })) }, h('span', { text: 'Next house' })) : null, again, h('button', { class: 'btn ghost', text: 'All houses', onClick: () => (s.close(), app.go('demolition-houses')) }));
    body.append(actions);
    const s = sheet(body, () => {
      modal = false;
      // Put away with a tap outside: the house is down, so the next thing is a new one.
      window.setTimeout(() => el.isConnected && attempt.down && !modal && restart(), 0);
    });
  };

  const openPause = (): void => {
    if (modal || paused) return;
    endTouch();
    app.play('tap');
    paused = true;
    const toggle = (text: string, key: 'sound' | 'reducedMotion' | 'haptics'): HTMLElement => {
      const btn = h('button', {
        class: `toggle${app.save.settings[key] ? ' on' : ''}`,
        role: 'switch',
        'aria-checked': String(app.save.settings[key]),
        'aria-label': text,
        onClick: () => {
          app.save.settings[key] = !app.save.settings[key];
          app.persist();
          app.applySettings();
          renderer.reducedMotion = blasts.reducedMotion = app.reducedMotion;
          btn.classList.toggle('on', app.save.settings[key]);
          btn.setAttribute('aria-checked', String(app.save.settings[key]));
        },
      });
      return h('div', { class: 'setting-row' }, h('b', { text }), btn);
    };
    const leave = (go: () => void): void => {
      s.close();
      go();
    };
    const body = h(
      'div',
      { class: 'sheet-body dd dd-sheet' },
      h('h2', { text: 'Paused' }),
      h('p', { class: 'dd-lede', text: `${house.number} · ${house.name}. ${def.tee}` }),
      toggle('Sound', 'sound'),
      toggle('Vibration', 'haptics'),
      toggle('Reduce motion', 'reducedMotion'),
      h(
        'div',
        { class: 'sheet-actions stack' },
        h('button', { class: 'btn primary', text: 'Resume', onClick: () => s.close() }),
        h('button', { class: 'btn ghost', text: 'Start this house again', onClick: () => leave(restart) }),
        h('button', { class: 'btn ghost', text: 'All houses', onClick: () => leave(() => app.go('demolition-houses')) }),
        h('button', { class: 'btn ghost', text: 'Home', onClick: () => leave(() => app.go('house-in-one')) }),
      ),
    );
    const s = sheet(body, () => {
      paused = false;
      last = performance.now();
    });
  };

  /** The house back up, at once. The club, the mark and the ghost of the last pull stay as they were. */
  const restart = (): void => {
    endTouch();
    window.clearTimeout(stampTimer);
    document.querySelectorAll('.sheet-wrap').forEach((s) => s.remove());
    el.querySelectorAll('.dd-stamp').forEach((s) => s.remove());
    el.classList.remove('celebrate');
    readout.classList.remove('show');
    attempt = new Attempt(setup);
    renderer.load(attempt.world);
    blasts.load(attempt.world, range);
    renderer.snapCamera();
    shot = null;
    done = null;
    downAt = 0;
    hitStop = slowmo = swingT = acc = 0;
    slowRate = SLOW;
    modal = paused = false;
    shownMeter = chalked = '';
    tickStep = 0;
    guideStale = true;
    const r = store.demRec(house.id);
    (card.querySelector('.dd-obj-text') as HTMLElement).textContent = `Par ${def.par}${r.best ? ` · best ${r.best}` : ''}`;
    app.play('tap');
    renderCard();
    renderMeter();
  };

  // --------------------------------------------------------------- loop

  const onHide = (): void => {
    if (document.visibilityState === 'hidden' && !modal) openPause();
  };
  document.addEventListener('visibilitychange', onHide);

  let raf = 0;
  let last = performance.now();
  let acc = 0;
  const frame = (now: number): void => {
    raf = requestAnimationFrame(frame);
    const real = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    const w = canvas.clientWidth || window.innerWidth;
    const hh = canvas.clientHeight || window.innerHeight;
    if (renderer.width !== w || renderer.height !== hh) {
      renderer.resize(w, hh);
      renderer.snapCamera();
    }
    const stopped = paused || held;
    let scale = stopped ? 0 : 1;
    if (hitStop > 0 && !stopped) {
      hitStop -= real;
      scale = 0;
    }
    if (slowmo > 0 && scale > 0) {
      slowmo -= real;
      scale *= slowRate;
      if (slowmo <= 0) slowRate = SLOW;
    }
    acc += real * scale;
    let steps = 0;
    while (acc >= DT && steps < 12) {
      attempt.step();
      acc -= DT;
      steps++;
      // Contact holds the world on its own frame, not the end of this one.
      if (attempt.sim.some((e) => e.t === 'struck')) {
        acc = 0;
        break;
      }
    }
    if (steps >= 12) acc = 0;
    if (attempt.sim.length) {
      const ev = attempt.sim.splice(0);
      renderer.ingest(ev);
      blasts.ingest(ev);
      feel(ev);
    }
    if (attempt.events.length) react(attempt.events.splice(0));
    if (swingT > 0) swingT -= real * scale;

    if (done && now - downAt > 2200 && (attempt.world.settled || now - downAt > WATCH) && !paused) {
      const go = done;
      done = null;
      go();
    }

    renderMeter();
    const quiet = !attempt.busy && !attempt.down;
    el.classList.toggle('flying', attempt.busy || attempt.down);
    if (guideStale && quiet) {
      guideStale = false;
      guide.show(attempt.world.predictSlug(swing()), club, 1);
    } else if (!quiet && !attempt.down && touch?.kind !== 'aim') guide.show(null, club, 1);
    if (attempt.down) guide.show(null, club, 1);
    const learnt = store.data.demolition.coached;
    const teach = learnt < COACHED_SHOTS && quiet && !modal;
    coach.classList.toggle('hidden', !teach || reading || touch?.kind === 'pull');
    if (teach) {
      const step = learnt === 0 ? (moved ? 1 : 0) : 2;
      coach.querySelectorAll('li').forEach((li, i) => li.classList.toggle('now', i === step));
    }

    const tee = attempt.world.info.tee;
    // The golfer opens up the way the ball will start: out one side for a bend back the other.
    const face = (Math.atan2(mark.x - tee.x, tee.z - mark.z) * 180) / Math.PI - bend * 26;
    const view: ViewState = {
      phase: attempt.busy || attempt.down || swingT > 0 ? 'flight' : 'aim',
      ball: CLUB_BALL[club],
      yaw: face,
      pitch: 10,
      power: touch?.kind === 'pull' || swingT > 0 ? power : 0.1,
      prediction: null,
      guideFull: false,
      guideStretch: 0,
      golfers: 1,
      inspect: reading && quiet ? { version: 1 + attempt.shots, patch: [], sure: [], chained: [], at: null, press: worth() } : null,
      zoom: false,
      pins: [],
      target: quiet ? mark : null,
      collapse: null,
      finale: attempt.down && !calm(),
    };
    renderer.update(real * scale, view);
    blasts.update(stopped ? 0 : hitStop > 0 ? real : real * scale, { frozen: hitStop > 0 });
    guide.face();
    renderChalk();
    renderer.render();
  };
  let moved = false;
  canvas.addEventListener('pointerup', () => (moved = true));

  setClub(club);
  renderCard();
  renderMeter();
  if (rec.openers[0]) recall(rec.openers[0]);
  say(def.tee, 4200);
  raf = requestAnimationFrame(frame);

  // Automation hook for the look script and the smoke run.
  (window as unknown as { __demolition?: unknown }).__demolition = {
    get attempt() {
      return attempt;
    },
    renderer,
    hold(on: boolean) {
      held = on;
    },
    restart,
    hit,
    aim(s: Partial<Swing>) {
      if (s.club) setClub(s.club);
      if (s.mark) mark = { ...s.mark };
      power = s.power ?? power;
      bend = s.bend ?? bend;
      guideStale = true;
    },
    read: setReading,
    get swing() {
      return swing();
    },
    screen: (x: number, y: number, z: number) => renderer.project(x, y, z),
    get modal() {
      return modal;
    },
  };

  const windTimer = window.setInterval(() => {
    if (!document.hidden) app.play('wind', 0.55);
  }, 5000);
  app.play('wind', 0.45);

  return {
    el,
    destroy: () => {
      window.clearInterval(windTimer);
      for (const t of [captionTimer, readTimer, stampTimer]) window.clearTimeout(t);
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onHide);
      document.removeEventListener('gesturestart', stopGesture);
      document.querySelectorAll('.sheet-wrap').forEach((s) => s.remove());
      blasts.dispose();
      renderer.dispose();
    },
  };
}

/** What each club does, in the words the caddie would use. */
const CLUB_SAYS: Record<ClubId, string> = {
  blast: 'Blast: punches in and goes off. Harder goes deeper.',
  drill: 'Drill: straight through everything it is lined up with.',
  sweep: 'Sweep: cuts along the wall. Windows cost it nothing.',
};

/** The clubs a house is known to go in one with, and which of them have done it. */
export function acesRow(house: HouseDef, aces: readonly ClubId[]): HTMLElement {
  return h('p', { class: 'dm-aces', role: 'img', 'aria-label': aces.length ? `Down in one with ${aces.map((c) => CLUB_NAMES[c].toLowerCase()).join(', ')}` : 'Not yet down in one' }, h('span', { text: 'In one' }), ...CLUBS.filter((c) => demolitionDef(house).ones.includes(c) || aces.includes(c)).map((c) => h('i', { class: aces.includes(c) ? 'on' : '', html: CLUB_ICON[c] })));
}
