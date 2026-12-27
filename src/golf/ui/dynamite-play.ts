import type { App, ScreenInstance } from '../../app';
import { h } from '../../ui/dom';
import { ICON } from '../../ui/icons';
import { sheet } from '../../ui/screens/common';
import { dynamiteDef, dynamiteJob, dynamiteSetup, dynamiteStars } from '../game/dynamite';
import { HOUSES, getHouse, type HouseDef } from '../game/houses';
import { bagOf, fmtPar, holeOut, houseInPlay, over, roundSetup, sayPar, scoreWord, spend, toPar, type StreetRound } from '../game/round';
import { DynamiteView } from '../render/dynamite';
import { moodFor } from '../../foreman/render/mood';
import { GolfRenderer, type ViewState } from '../render/scene';
import { DYNAMITE_TUNING, comboMult, swipePower, yawToHouse, zoneOf, type AimPoint, type Grade, type SwingInput, type Throw } from '../sim/dynamite';
import { DynamiteRound, type RoundEvent } from '../sim/dynamite-round';
import { MATERIALS } from '../sim/materials';
import { clamp } from '../sim/math';
import type { Part } from '../sim/parts';
import { DT, golferSpots, type SimEvent, type WeakKind } from '../sim/world';
import { createJuice, starRow } from './hud';
import { scorecardSheet } from './scorecard';

/**
 * Dynamite Golf: the launcher beside the tee lobs a stick toward the house and the player drives a
 * ball into it as it comes down through the ring. A flick is a swing: its moment is the timing, and
 * so the grade; its direction (from where the thumb came down) is the line into the house, and its
 * speed the power, refined as the thumb carries on until the ball meets the stick. A tap or a
 * click has no flick, so its timing is the line too (early pulls left, late pushes right). The round
 * (sim/dynamite-round.ts) owns the rules; this file reads it, draws the HUD and plays the feedback.
 */

const T = DYNAMITE_TUNING;
const DEG = Math.PI / 180;
/** Most sounds started in one frame. */
const SOUND_BUDGET = 7;
/** Hit-stop at contact, seconds of real time: the world holds on the frame of the hit. */
const HIT_STOP: Record<Grade, number> = { perfect: 0.15, good: 0.06, sliced: 0.03 };
/** A camera punch at contact (degrees of zoom). */
const PUNCH: Record<Grade, number> = { perfect: 4.2, good: 2.2, sliced: 0.8 };
const GRADE_WORD: Record<Grade, string> = { perfect: 'PERFECT', good: 'GOOD', sliced: 'SLICED' };
const WEAK_WORD: Record<WeakKind, string> = { crack: 'Cracked lintel', tank: 'Gas tank', beam: 'Support beam' };
const SLOW_RATE = 0.3;
/** Seconds before the first tell: a look at the house and its weak points. */
const LEAD = 1.2;
/** The same in a round, with the tee sign up. */
const TEE_LEAD = 2.4;
/** Longest the finale is watched before a round moves on (ms). */
const ROUND_FINALE = 4200;
/** A touch that moves this far (px) is a flick, not a tap, and swings there and then. */
const COMMIT = 24;
/** Swipe speed is read over this window (s). */
const SPEED_WINDOW = 0.045;

const newSeed = (): number => (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;

export function dynamitePlayScreen(app: App, params: Record<string, string>): ScreenInstance {
  const store = app.golf;
  // A round of the street (or the day's five), one house of it at a time; or one house on its own.
  const kind = params.round === 'street' || params.round === 'daily' ? params.round : null;
  const run: StreetRound | null = kind ? (store.roundUnderWay(kind, params.day || undefined) ?? store.startRound(kind)) : null;
  const asked = getHouse(params.id ?? '');
  const house: HouseDef = run ? (houseInPlay(run) as HouseDef) : asked && store.dynOpen(asked.id) ? asked : store.dynHouse;
  const visiting = run?.kind === 'daily';
  /** Sticks thrown at this house before it was left and come back to. */
  const before = run?.spent ?? 0;
  const def = dynamiteDef(house);
  const houseIx = HOUSES.indexOf(house);
  const calm = (): boolean => app.reducedMotion;

  let firstEver = store.dynStart(house, visiting);
  const build = (seed: number): DynamiteRound => run ? new DynamiteRound(roundSetup(run, { firstEver, lead: TEE_LEAD })) : new DynamiteRound(dynamiteSetup(house, seed, { firstEver, lead: LEAD }));
  let round = build(params.seed ? Number(params.seed) : newSeed());

  const lowPower = (navigator.hardwareConcurrency ?? 8) <= 4;
  const canvas = h('canvas', { class: 'golf-canvas', 'aria-label': 'The house, the launcher and the tee. Tap or flick as the stick comes down through the ring; a flick aims.' });
  const renderer = new GolfRenderer(canvas, round.world, { lowPower, reducedMotion: app.reducedMotion, mood: moodFor(house.id) });
  const sticks = new DynamiteView(renderer, round.world, round.range);

  // ------------------------------------------------------------- state

  /** The thumb (or mouse) on the screen: where and when it went down, its path since, and whether it has swung yet. */
  let touch: { id: number; x0: number; y0: number; t0: number; pts: Array<{ t: number; x: number; y: number }>; speed: number; swung: boolean } | null = null;
  let paused = false;
  let held = false;
  let modal = false;
  /** Real seconds of hit-stop left, and what happened in the step it is holding back. */
  let hitStop = 0;
  let pending: { round: RoundEvent[]; sim: SimEvent[] } | null = null;
  let slowmo = 0;
  let slowRate = SLOW_RATE;
  /** Seconds the golfer's downswing has left to play. */
  let swingT = 0;
  let finale = false;
  let finaleAt = 0;
  let finaleDone: (() => void) | null = null;
  /** Screen readers and switches: swing for me at the next stick, on a fair (not perfect) moment. */
  let assist = false;
  let misses = 0;
  /** The bar: what it shows, and where this throw started from (for the +N% chip). */
  let shownPct = -1;
  let throwFrom = 0;
  let tickStep = 0;
  /** The launcher's tell: when it started on the world clock, and the beeps already played. */
  let tellAt = -1;
  let beeps = 0;

  // --------------------------------------------------------------- HUD

  const pauseBtn = h('button', { class: 'dd-icon', 'aria-label': 'Pause', html: ICON.pause, onClick: () => openPause() });
  const titleEl = h('div', { class: 'dd-hud-title' });
  const objText = h('span', { class: 'dd-obj-text' });
  const objCount = h('b', { class: 'dd-obj-count' });
  const gainChip = h('span', { class: 'dy-gain', 'aria-hidden': 'true' });
  const barFill = h('i', { class: 'dy-bar-fill' });
  const barNotch = h('i', { class: 'dy-bar-notch' });
  const bar = h('div', { class: 'dy-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, barFill, barNotch);
  barNotch.style.left = `${def.target * 100}%`;
  const card = h('div', { class: 'dd-card' }, titleEl, h('div', { class: 'dd-obj' }, objText, h('span', { class: 'dy-count' }, gainChip, objCount)), bar);
  // The combo: GOOD-or-better hits in a row, and what the next one is worth.
  const comboVal = h('b', { text: '×1' });
  const comboPips = h('span', { class: 'dy-combo-pips', 'aria-hidden': 'true' }, ...T.combo.mult.slice(1).map(() => h('i')));
  const combo = h('div', { class: 'dy-combo', role: 'status', 'aria-label': 'Combo: none' }, h('span', { class: 'dy-combo-label', text: 'Combo' }), comboVal, comboPips);
  const top = h('header', { class: 'dd-top' }, pauseBtn, card, combo);

  const caption = h('p', { class: 'dd-caption', 'aria-live': 'polite' });
  const swingBtn = h('button', {
    class: 'dd-sr',
    text: 'Swing at the next stick',
    onClick: () => {
      assist = true;
    },
  });
  const bottom = h('div', { class: 'dd-bottom' }, caption, swingBtn);

  // The call: over the launcher, or on the edge a crossing toss comes from.
  const callLaunch = h('div', { class: 'dy-call launch', 'aria-hidden': 'true' }, h('b'));
  const callL = h('div', { class: 'dy-call l', 'aria-hidden': 'true' }, h('b'));
  const callR = h('div', { class: 'dy-call r', 'aria-hidden': 'true' }, h('b'));
  const callSr = h('p', { class: 'dd-sr', role: 'status' });
  // The first rounds' two lines. The one that applies right now is the bright one.
  const coach = h('ol', { class: 'dy-coach hidden', 'aria-label': 'How to swing' }, h('li', { text: 'Swing as the shadow meets the ring', 'data-n': '1' }), h('li', { text: 'Flick toward a glowing target', 'data-n': '2' }));

  const SVGNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('class', 'dd-pull dy-trail');
  svg.setAttribute('aria-hidden', 'true');
  const trailRim = document.createElementNS(SVGNS, 'polyline');
  trailRim.setAttribute('class', 'dy-trail-rim');
  const trailLine = document.createElementNS(SVGNS, 'polyline');
  trailLine.setAttribute('class', 'dy-trail-line');
  svg.append(trailRim, trailLine);
  const strikeCall = h('div', { class: 'dd-strike', 'aria-live': 'polite' });
  const pops = [0, 1, 2].map(() => h('div', { class: 'dy-pop', 'aria-hidden': 'true' }));

  // The tee sign: which house this is, its par, and what is in the bag. Up while the golfer settles.
  const sign = run
    ? h(
        'div',
        { class: 'dy-tee', role: 'status' },
        h('span', { class: 'dy-tee-no', text: `House ${run.card.length + 1} of ${run.houses.length}` }),
        h('b', { text: house.name }),
        h('span', { class: 'dy-tee-row' }, h('span', { text: `Par ${def.par}` }), h('span', { text: `${bagOf(run) - before} stick${bagOf(run) - before === 1 ? '' : 's'}` }), run.card.length ? h('span', { 'aria-label': sayPar(toPar(run)), text: fmtPar(toPar(run)) }) : null),
        h('p', { text: def.tee }),
      )
    : null;

  const el = h('main', { class: 'screen golf-play dd dy' }, canvas, svg, ...pops, strikeCall, callLaunch, callL, callR, callSr, coach, top, bottom, sign);
  const { shout, flash, rattle, confetti } = createJuice(el, calm);

  let captionTimer = 0;
  const say = (text: string, ms = 2600): void => {
    caption.textContent = text;
    caption.classList.add('show');
    window.clearTimeout(captionTimer);
    captionTimer = window.setTimeout(() => caption.classList.remove('show'), ms);
  };

  const renderCard = (): void => {
    const left = round.left;
    const crate = round.jobDone;
    titleEl.replaceChildren(
      h('span', { class: 'dd-no', text: house.number }),
      h('b', { text: house.name }),
      crate ? h('span', { class: 'dd-down', text: 'Crate' }) : h('span', { class: `dd-down${left <= 1 ? ' last' : ''}` }, `${left} `, h('span', { class: 'dd-down-word', text: `${run ? 'stick' : 'throw'}${left === 1 ? '' : 's'} ` }), 'left'),
    );
    if (crate) objText.textContent = run ? 'Hit it perfect: −1' : `Done in ${round.stats.throws}. Free swing.`;
    else if (run) objText.replaceChildren(`Par ${def.par} · `, h('span', { class: 'dd-nowrap', 'aria-label': `round ${sayPar(toPar(run))}`, text: `round ${fmtPar(toPar(run))}` }));
    else objText.replaceChildren(`${dynamiteJob(house)} · `, h('span', { class: 'dd-nowrap', text: `par ${def.par}` }));
    card.classList.toggle('done', crate);
  };

  /** The bar follows the house down continuously; the chip says what this throw has done so far. */
  const renderBar = (): void => {
    const share = round.world.demolition();
    const pct = Math.round(share * 100);
    if (pct === shownPct) return;
    const grew = pct > shownPct && shownPct >= 0;
    shownPct = pct;
    barFill.style.transform = `scaleX(${clamp(share, 0, 1).toFixed(4)})`;
    objCount.textContent = `${pct}%`;
    bar.setAttribute('aria-valuenow', String(pct));
    bar.setAttribute('aria-label', `${pct}% of the house down. The job is ${Math.round(def.target * 100)}%.`);
    const gain = pct - Math.round(throwFrom * 100);
    if (grew && gain > 0) {
      gainChip.textContent = `+${gain}%`;
      gainChip.classList.remove('pop');
      void gainChip.offsetWidth;
      gainChip.classList.add('pop', 'on');
    }
    // A bright tick for every five points, climbing as the bar fills toward the job.
    const step = Math.floor(pct / 5);
    if (step > tickStep) {
      tickStep = step;
      app.play('jobTick', Math.min(1, share / Math.max(0.01, def.target)));
    }
  };

  let comboShown = -1;
  const renderCombo = (): void => {
    const n = round.combo;
    if (n === comboShown) return;
    const grew = n > comboShown;
    comboShown = n;
    const m = comboMult(n);
    comboVal.textContent = `×${m === 1 ? '1' : m.toFixed(1)}`;
    combo.setAttribute('aria-label', n ? `Combo: ${n} in a row, blasts times ${m.toFixed(1)}` : 'Combo: none');
    comboPips.querySelectorAll('i').forEach((p, i) => p.classList.toggle('lit', i < n - 1 || (n >= T.combo.mult.length && i < T.combo.mult.length)));
    combo.classList.toggle('hot', n >= 2);
    combo.classList.toggle('out', n === 0);
    if (grew && n > 1) {
      combo.classList.remove('tick');
      void combo.offsetWidth;
      combo.classList.add('tick');
    }
  };

  /** Where a world point is on the screen, in the element's own pixels. */
  const onScreen = (x: number, y: number, z: number): { x: number; y: number } | null => renderer.project(x, y, z);

  /**
   * The readout at the contact point: the grade, the combo, and a strip with the windows in the
   * middle and a tick where this swing fell. A whiff says which way it missed.
   */
  let strikeTimer = 0;
  const readout = (word: string, sub: string, tone: 'pure' | 'good' | 'sliced' | 'early' | 'late' | 'plain', at: { x: number; y: number } | null, err?: number): void => {
    const kids: HTMLElement[] = [h('b', { text: word })];
    if (sub) kids.push(h('span', { class: 'dd-strike-sub', text: sub }));
    if (err !== undefined) {
      const S = T.swing;
      const span = S.slice * 1.25;
      const mark = h('i', { class: 'dd-strike-tick' });
      mark.style.left = `${50 + clamp(err / span, -1, 1) * 50}%`;
      const goodBand = h('i', { class: 'dy-band-good' });
      goodBand.style.width = `${((2 * S.good) / (2 * span)) * 100}%`;
      const band = h('i', { class: 'dd-strike-band' });
      band.style.width = `${((2 * S.perfect) / (2 * span)) * 100}%`;
      kids.push(h('span', { class: 'dd-strike-strip', 'aria-hidden': 'true' }, goodBand, band, mark));
    }
    strikeCall.replaceChildren(...kids);
    strikeCall.className = `dd-strike dy-strike ${tone}`;
    const wide = renderer.width || window.innerWidth;
    const tall = renderer.height || window.innerHeight;
    // Under the contact point, over the lawn: the house above it is where the eye goes next.
    const x = clamp(at?.x ?? wide / 2, 110, wide - 110);
    const y = clamp((at?.y ?? tall * 0.55) + 150, 220, tall - 60);
    strikeCall.style.left = `${x}px`;
    strikeCall.style.top = `${y}px`;
    void strikeCall.offsetWidth;
    strikeCall.classList.add('show');
    window.clearTimeout(strikeTimer);
    strikeTimer = window.setTimeout(() => strikeCall.classList.remove('show'), tone === 'early' || tone === 'late' ? 1500 : 1150);
  };

  /** A callout where something went up in the house: INSIDE!, a weak point, a chain. */
  let popIx = 0;
  const pop = (word: string, sub: string, tone: 'gold' | 'hot' | 'paper', x: number, y: number, z: number, lift = 0): void => {
    const p = onScreen(x, y, z);
    if (!p) return;
    const node = pops[popIx++ % pops.length] as HTMLElement;
    node.replaceChildren(h('b', { text: word }), sub ? h('span', { text: sub }) : '');
    node.className = `dy-pop ${tone}`;
    const wide = renderer.width || window.innerWidth;
    node.style.left = `${clamp(p.x, 120, wide - 120)}px`;
    node.style.top = `${clamp(p.y - 30 - lift, 150, (renderer.height || window.innerHeight) - 160)}px`;
    void node.offsetWidth;
    node.classList.add('show');
  };

  let callUntil = 0;
  const showCall = (launcher: boolean, side: -1 | 0 | 1, crate: boolean): void => {
    const word = crate ? 'CRATE' : 'FORE';
    for (const n of [callLaunch, callL, callR]) n.classList.remove('on', 'crate');
    if (launcher) {
      const at = sticks.launcherScreen();
      if (at) {
        (callLaunch.firstChild as HTMLElement).textContent = word;
        callLaunch.style.left = `${clamp(at.x, 60, (renderer.width || window.innerWidth) - 60)}px`;
        callLaunch.style.top = `${clamp(at.y - 18, 120, (renderer.height || window.innerHeight) - 40)}px`;
        void callLaunch.offsetWidth;
        callLaunch.classList.add('on');
        callLaunch.classList.toggle('crate', crate);
      }
    } else
      for (const [node, s] of [
        [callL, -1],
        [callR, 1],
      ] as const) {
        if (side !== s) continue;
        (node.firstChild as HTMLElement).textContent = word;
        node.style.top = `${clamp(sticks.trapScreenY(s) - 78, 96, (renderer.height || window.innerHeight) - 150)}px`;
        void node.offsetWidth;
        node.classList.add('on');
      }
    callSr.textContent = crate ? 'The crate. One free swing.' : launcher ? 'Fore. From the launcher.' : `Fore. Crossing from the ${side < 0 ? 'left' : 'right'}.`;
    callUntil = round.world.time + (crate ? T.launcher.crateTell : T.launcher.tell) + 0.5;
  };

  // ------------------------------------------------------------ the swing

  const blocked = (): boolean => paused || modal || round.over || finale;
  const inPlay = (): Throw | null => round.current[0]?.th ?? null;

  /**
   * The world yaw a flick on the screen means: the line that goes where the thumb went. For each
   * yaw, where the shot is headed (at the weak point it would lock on to, else deep in at the
   * height it would go in at) is projected, and the yaw whose point lies along the flick from where
   * the thumb came down wins. So a flick at something on the screen goes at that thing, wherever
   * the thumb started and whatever the perspective.
   */
  const yawForFlick = (th: Throw, ox: number, oy: number, dx: number, dy: number): number | undefined => {
    const z = zoneOf(th);
    const r = round.range;
    const want = Math.atan2(dy, dx);
    const straight = yawToHouse(z.x, z.z, r);
    const deep = r.depth * T.shot.perfect.depth;
    let best: number | undefined;
    let bd = Infinity;
    let locked: AimPoint | null = null;
    for (let yaw = straight - T.swing.maxYaw; yaw <= straight + T.swing.maxYaw + 1e-6; yaw += 0.4) {
      const c = Math.cos(yaw * DEG);
      const aim = round.aimPoint(z.x, z.z, yaw);
      const d = (z.z - r.wallZ + (aim.depth ?? deep)) / c;
      const P = onScreen(z.x + Math.sin(yaw * DEG) * d, aim.y, z.z - c * d);
      if (!P) continue;
      let diff = Math.abs(Math.atan2(P.y - oy, P.x - ox) - want);
      if (diff > Math.PI) diff = 2 * Math.PI - diff;
      if (diff < bd) {
        bd = diff;
        best = yaw;
        locked = aim.depth === undefined ? null : aim;
      }
    }
    // Every line in a weak point's lock projects onto the weak point itself, so the match above
    // cannot tell them apart: a flick that picked one goes dead on it.
    const w = locked && round.world.weak.find((k) => k.alive && k.y === locked.y && Math.abs(r.wallZ - k.z - (locked.depth as number)) < 1e-6);
    return w ? Math.atan2(w.x - z.x, z.z - w.z) / DEG : best;
  };

  /** The swing: straight to the round, in the same task as the gesture. Nothing waits on a frame. */
  const swing = (input: SwingInput = {}, ago = 0): boolean => {
    if (blocked() || hitStop > 0) return false;
    const plan = round.swing(input, ago);
    if (!plan) return false;
    swingT = 0.45;
    sticks.swung();
    app.play('driverPing', 1);
    app.buzz(8);
    return true;
  };

  /** The flick so far, read as an aim: its line from where the thumb came down, and its power. */
  const flick = (): SwingInput | null => {
    const th = inPlay();
    const last = touch?.pts[touch.pts.length - 1];
    if (!touch || !th || !last) return null;
    const dx = last.x - touch.x0;
    const dy = last.y - touch.y0;
    // Speed: the fastest stretch of the flick so far, over a short window, in screen heights a second.
    const pts = touch.pts;
    for (let i = pts.length - 1, j = i; i > 0 && i >= pts.length - 4; i--) {
      while (j > 0 && (pts[i] as { t: number }).t - (pts[j] as { t: number }).t < SPEED_WINDOW) j--;
      const p = pts[i] as { t: number; x: number; y: number };
      const q = pts[j] as { t: number; x: number; y: number };
      const dt = p.t - q.t;
      if (dt >= 0.008) touch.speed = Math.max(touch.speed, Math.hypot(p.x - q.x, p.y - q.y) / dt);
    }
    const rect = canvas.getBoundingClientRect();
    const yaw = yawForFlick(th, touch.x0 - rect.left, touch.y0 - rect.top, dx, dy);
    return yaw === undefined ? null : { yaw, power: swipePower(touch.speed / (renderer.height || window.innerHeight)) };
  };

  const drawTrail = (): void => {
    if (!touch) return;
    const pts = touch.pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    trailRim.setAttribute('points', pts);
    trailLine.setAttribute('points', pts);
  };

  let trailTimer = 0;
  const endTouch = (): void => {
    touch = null;
    window.clearTimeout(trailTimer);
    svg.classList.add('fade');
    trailTimer = window.setTimeout(() => svg.classList.remove('on', 'fade', 'perfect'), 380);
  };

  // A mouse swings on the press (the click is the timing; a drag after it still aims). A thumb is
  // read as a flick the moment it has moved far enough, and swings then, aimed; one that lifts
  // without moving was a tap, and swings dated back to when it touched.
  canvas.addEventListener('pointerdown', (ev) => {
    if (touch || blocked()) return;
    const mouse = ev.pointerType === 'mouse';
    if (mouse && !swing({})) return;
    canvas.setPointerCapture(ev.pointerId);
    touch = { id: ev.pointerId, x0: ev.clientX, y0: ev.clientY, t0: ev.timeStamp / 1000, pts: [{ t: ev.timeStamp / 1000, x: ev.clientX, y: ev.clientY }], speed: 0, swung: mouse };
    window.clearTimeout(trailTimer);
    svg.classList.remove('fade', 'perfect');
    svg.classList.add('on');
    drawTrail();
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!touch || touch.id !== ev.pointerId) return;
    const evs = ev.getCoalescedEvents?.() ?? [];
    for (const e of evs.length ? evs : [ev]) touch.pts.push({ t: e.timeStamp / 1000, x: e.clientX, y: e.clientY });
    if (touch.pts.length > 40) touch.pts.splice(0, touch.pts.length - 40);
    drawTrail();
    if (Math.hypot(ev.clientX - touch.x0, ev.clientY - touch.y0) < COMMIT) return;
    const aim = flick();
    if (!aim) return;
    if (!touch.swung) touch.swung = swing(aim);
    else round.steer(aim);
  });
  canvas.addEventListener('pointerup', (ev) => {
    if (!touch || touch.id !== ev.pointerId) return;
    if (!touch.swung) swing({}, Math.max(0, ev.timeStamp / 1000 - touch.t0));
    endTouch();
  });
  canvas.addEventListener('pointercancel', (ev) => {
    if (touch && touch.id === ev.pointerId) endTouch();
  });
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') openPause();
    else if ((ev.key === ' ' || ev.key === 'Enter') && !ev.repeat && document.activeElement === document.body) {
      ev.preventDefault();
      swing({});
    }
  };
  window.addEventListener('keydown', onKey);
  // Nothing on this screen scrolls or zooms: a flick must never turn into a page gesture.
  const stopTouch = (ev: TouchEvent): void => {
    if (ev.cancelable && !(ev.target as HTMLElement).closest('.sheet-wrap')) ev.preventDefault();
  };
  el.addEventListener('touchmove', stopTouch, { passive: false });
  const stopGesture = (ev: Event): void => ev.preventDefault();
  document.addEventListener('gesturestart', stopGesture);

  // ------------------------------------------------------------ feedback

  const variant = (p: Part): 'wood' | 'steel' | 'concrete' | 'brick' => {
    const m = MATERIALS[p.mat].sound;
    return m === 'wood' ? 'wood' : m === 'steel' ? 'steel' : m === 'concrete' ? 'concrete' : 'brick';
  };

  /** What the world did this frame, heard and felt. */
  const sounds = (events: SimEvent[]): void => {
    const P = round.world.parts;
    let budget = SOUND_BUDGET;
    const play = (...args: Parameters<App['play']>): void => {
      if (budget-- > 0) app.play(...args);
    };
    let glass = 0;
    let booms = 0;
    for (const e of events) {
      switch (e.t) {
        case 'toss':
          app.play('trapSnap', e.crate ? 1 : 0.8);
          break;
        case 'dud':
          app.play('dud', e.crate ? 1 : 0.8);
          app.buzz(10);
          break;
        case 'fizzle':
          app.play('dud', 1);
          break;
        case 'punch': {
          if (e.glass) {
            if (glass++ === 0) play('glass', 0.9);
          } else play('crack', 0.8, variant(P[e.part] as Part));
          break;
        }
        case 'hit': {
          const p = P[e.part] as Part;
          if (p.kind === 'glass' || e.broke) break;
          play(MATERIALS[p.mat].sound === 'soft' || MATERIALS[p.mat].sound === 'leaf' ? 'thump' : 'crack', Math.min(1, e.speed / 30) * 0.6, variant(p));
          break;
        }
        case 'break': {
          const p = P[e.part] as Part;
          const m = MATERIALS[p.mat];
          if (m.sound === 'glass' || m.sound === 'ceramic') {
            if (glass++ === 0) play('glass', p.kind === 'glass' ? 0.9 : 0.55);
          } else if (p.kind === 'column' || p.kind === 'beam' || p.kind === 'lintel') play('snap', 0.8);
          else play('crack', 0.7, variant(p));
          break;
        }
        case 'ground':
          if (e.speed > 4) play('thump', Math.min(1, e.speed / 15));
          break;
        case 'knock':
          play('impact', 0.3);
          break;
        case 'creak':
          play('creak', 0.6);
          break;
        case 'collapse':
          play('rumble', Math.min(1, e.count / 60));
          app.buzz([20, 40, 20]);
          if (e.count > 30) rattle();
          if (e.roof && !calm()) renderer.fx.shake = Math.min(1, renderer.fx.shake + 0.2);
          break;
        case 'land':
          if (e.speed > 5) play('impact', Math.min(0.8, e.speed / 14));
          break;
        case 'blast': {
          booms++;
          const stick = e.stick !== undefined;
          const crate = e.grade === 'crate';
          if (stick) app.play('dynamite', crate ? 1.2 : e.weak ? 1.15 : e.grade === 'sliced' ? 0.6 : e.grade === 'perfect' || e.inside ? 1 : 0.8);
          else app.play('detonate', 1, 'heavy');
          if (e.inside) app.play('rumble', 0.7);
          app.buzz(crate ? [60, 40, 90] : stick ? [45, 25, 30] : 30);
          flash(crate ? 'rgba(255,236,170,0.55)' : e.weak ? 'rgba(255,236,190,0.45)' : e.grade === 'perfect' ? 'rgba(255,240,200,0.34)' : 'rgba(255,170,70,0.24)');
          rattle(crate || !!e.weak || booms > 1);
          if (e.inside || e.weak) renderer.punch(e.weak ? 3.2 : 1.8);
          if (!calm()) {
            if (crate) slow(1.2, 0.25);
            else if (e.weak) slow(0.7, 0.3);
            else if (booms > 1) slow(0.5, 0.35);
          }
          break;
        }
      }
    }
  };
  const slow = (secs: number, rate: number): void => {
    slowmo = Math.max(slowmo, secs);
    slowRate = Math.min(slowRate, rate);
  };

  /** The caddie: dry, unimpressed, on your side. A line now and then, never every throw. */
  let quips = houseIx + store.data.dynamite.rounds;
  /** The caddie has said what this house throws like. */
  let briefed = false;
  const line = (kind: 'miss' | 'chain' | 'fail' | 'bust' | 'under' | 'over' | 'three' | 'two' | 'one' | 'crate' | 'dud'): string => {
    const lines = {
      miss: ['Swing when the shadow meets the ring. Not before.', 'It was right there.', 'The ring is the clock. Watch the shadow, not the stick.', 'Closer than the last one. Barely.'],
      chain: ['That is the idea.', 'Now you are just showing off.', 'I felt that one in my teeth.'],
      fail: ['Out of sticks. The house is still laughing.', 'Aim for the glow. It is there for a reason.', 'Deeper is better. Hit them clean and hard.'],
      bust: ['Bag is empty. House is not. You see the problem.', 'We walk home from here.', 'Finish them sooner and they pay you back.'],
      under: ['Under par. Somebody call the county.', 'That is a card you keep in your wallet.', 'I have carried for worse. Much worse.'],
      over: ['It all came down in the end. So did I.', 'A lot of dynamite for a short street.'],
      three: ['That will play.', 'Do not let it go to your head.', 'I would have ducked. Glad you did not.'],
      two: ['Par. Nobody ever bought a round for par.', 'Down is down. Could be prettier.'],
      one: ['Ugly. It counts.', 'We do not have to tell anybody how many that took.'],
      crate: ['One free swing. Make it loud.', 'The whole crate. Do not think about it.'],
      dud: ['Good eye. That one was dead.', 'No fuse, no swing. You get that one back.'],
    }[kind];
    return lines[quips++ % lines.length] as string;
  };

  /** Sticks thrown stay thrown: they are saved as they go, so leaving a house does not hand them back. */
  const bookThrows = (): void => {
    if (!run || round.jobDone) return;
    spend(run, before + round.thrown);
    store.save();
  };

  /** What the round decided this frame: the calls, the hits and misses, the end. */
  const react = (events: RoundEvent[]): void => {
    // A weak point going up from inside is one callout, not two on top of each other.
    const weakNow = events.some((e) => e.t === 'weak');
    for (const e of events) {
      switch (e.t) {
        case 'telegraph':
          throwFrom = round.world.demolition();
          gainChip.classList.remove('on');
          sticks.telegraph(e.launcher, e.side, e.crate);
          sticks.setZone(round.throwInPlay);
          if (e.launcher) {
            tellAt = round.world.time;
            beeps = 0;
          } else app.play('fore', 0.85);
          showCall(e.launcher, e.side, e.crate);
          if (e.crate) say(line('crate'), 2400);
          bookThrows();
          renderCard();
          break;
        case 'fake':
          tellAt = -1;
          sticks.fake();
          app.play('clunk');
          app.buzz(12);
          break;
        case 'throw':
          if (e.dud) callSr.textContent = 'A dud. No fuse.';
          break;
        case 'hit':
          renderCombo();
          if (houseIx === 0 && !e.crate) store.dynTaught();
          break;
        case 'miss':
          misses++;
          if (e.fake) {
            const z = round.throwInPlay ? zoneOf(round.throwInPlay) : null;
            readout('FAKED', 'It never left', 'plain', z ? onScreen(z.x, z.y, z.z) : null);
          }
          else readout(e.timing === 'early' ? 'EARLY' : 'LATE', `by ${e.by.toFixed(2)} s`, e.timing === 'late' ? 'late' : 'early', null, (e.timing === 'early' ? -1 : 1) * e.by);
          renderCombo();
          if (misses % 3 === 0) say(line('miss'));
          break;
        case 'unhit':
          renderCombo();
          break;
        case 'free':
          readout('DUD', 'Throw back', 'plain', null);
          say(line('dud'), 2000);
          bookThrows();
          renderCard();
          break;
        case 'fizzle':
          readout('DUD', 'It had no fuse', 'plain', onScreen(e.x, e.y, e.z));
          renderCombo();
          break;
        case 'deep':
          if (weakNow) break;
          if (e.inside) pop('INSIDE!', `+${Math.round(e.bonus * 100)}% depth`, e.depth > 0.45 ? 'gold' : 'hot', e.x, e.y, e.z);
          else pop('DEEP', `+${Math.round(e.bonus * 100)}%`, 'paper', e.x, e.y, e.z);
          break;
        case 'weak': {
          const deep = events.find((k): k is Extract<RoundEvent, { t: 'deep' }> => k.t === 'deep');
          pop('WEAK POINT', `${WEAK_WORD[e.kind]} down${deep?.inside ? ` · inside +${Math.round(deep.bonus * 100)}%` : ''}`, 'gold', e.x, e.y, e.z, 40);
          app.play('heavyLanding', 1);
          app.play('earned');
          app.buzz([30, 30, 50]);
          break;
        }
        case 'chain':
          if (e.n >= 2) {
            shout(`CHAIN ×${e.n}`, e.n >= 3 ? 'gold' : 'hot', '', 'chain');
            app.play(e.n >= 3 ? 'earned' : 'bonus');
            if (e.n >= 3) say(line('chain'));
          }
          break;
        case 'job':
          renderCard();
          card.classList.remove('tick');
          void card.offsetWidth;
          card.classList.add('tick');
          app.play('bonus');
          break;
        case 'end':
          if (e.win) onWin();
          else onFail();
          break;
      }
    }
  };

  // ------------------------------------------------------------- the end

  const onWin = (): void => {
    const used = before + round.stats.throws;
    const stars = dynamiteStars(house, used);
    // The daily visits houses the street may not have opened: it leaves the street's records alone.
    const next = visiting ? undefined : store.dynComplete(house, { used, stars, streak: round.stats.bestCombo, chain: round.stats.chain });
    // On the card at once, so closing the game during the fireworks loses nothing.
    let best = false;
    if (run) {
      holeOut(run, used, round.cleanCrate, round.combo);
      if (over(run)) best = store.endRound(run);
      else store.save();
    }
    const fireworks = round.fireworks;
    endTouch();
    finale = true;
    finaleAt = performance.now();
    app.play('rumble', 1);
    app.play('houseDown');
    app.buzz([30, 60, 30, 60, 40]);
    if (!calm()) {
      slow(fireworks ? 1.2 : 0.7, 0.3);
      renderer.fx.shake = Math.min(1, renderer.fx.shake + 0.5);
    }
    finaleDone = () => {
      el.classList.add('celebrate');
      const score = used - (round.cleanCrate ? 1 : 0) - def.par;
      const word = run ? scoreWord(score) : fireworks ? (stars === 3 ? 'SKY HIGH' : 'FLATTENED') : stars === 3 ? 'FLATTENED' : 'DOWN. QUIETLY.';
      const stamp = h('div', { class: `dd-stamp${(run ? score < 0 : fireworks && stars >= 2) ? ' gold' : ''}`, role: 'status' }, h('b', { text: word }), h('span', { text: run ? `${house.name} · round ${fmtPar(toPar(run))}` : house.name }));
      el.append(stamp);
      app.play('total');
      if (fireworks) {
        confetti(stars === 3 ? 90 : stars === 2 ? 55 : 30);
        flash('rgba(255,214,102,0.5)');
        rattle(true);
        if (stars === 3) window.setTimeout(() => (app.play('earned'), confetti(60)), 700);
      }
      window.setTimeout(() => {
        stamp.remove();
        el.classList.remove('celebrate');
        if (!run) showDone(next, stars);
        else onward(() => (over(run) ? showCard(best) : app.go('dynamite', { round: run.kind, day: run.day })));
      }, run ? 1500 : 1700);
    };
  };

  /** Moves the round on, unless the game is paused: then as soon as it is not. */
  let waiting: (() => void) | null = null;
  const onward = (go: () => void): void => {
    if (paused) waiting = go;
    else if (el.isConnected) go();
  };

  /** The round is over: the scorecard. */
  const showCard = (best: boolean): void => {
    if (!run) return;
    modal = true;
    scorecardSheet(app, run, { best, quote: line(run.bust ? 'bust' : toPar(run) < 0 ? 'under' : 'over'), onClose: () => (modal = false) });
  };

  const showDone = (next: HouseDef | undefined, stars: number): void => {
    modal = true;
    const s0 = round.stats;
    const used = s0.throws;
    const chase = stars === 3 ? '' : stars === 2 ? ` Three stars takes ${def.par - 1}.` : ` Par is ${def.par}.`;
    const tally = h(
      'dl',
      { class: 'dd-tally' },
      h('dt', { text: 'Hits' }),
      h('dd', { text: `${s0.hits} of ${used}` }),
      h('dt', { text: 'Perfect' }),
      h('dd', { text: String(s0.perfect) }),
      h('dt', { text: 'Inside the house' }),
      h('dd', { text: String(s0.inside) }),
      h('dt', { text: 'Weak points' }),
      h('dd', { text: `${s0.weak} of ${round.world.weak.length}` }),
      h('dt', { text: 'Best combo' }),
      h('dd', { text: s0.bestCombo >= 2 ? `${s0.bestCombo} in a row` : 'none' }),
      h('dt', { text: 'Biggest chain' }),
      h('dd', { text: s0.chain >= 2 ? `${s0.chain} blasts` : 'none' }),
    );
    const body = h(
      'div',
      { class: 'sheet-body dd dd-sheet dy-done' },
      h('p', { class: 'dd-kicker', text: `House ${house.number} · down` }),
      h('h2', { text: house.name }),
      starRow(stars),
      h('p', { class: 'dd-quote', text: line(stars === 3 ? 'three' : stars === 2 ? 'two' : 'one') }),
      h('p', { class: 'dd-lede', text: `${dynamiteJob(house)}: done in ${used} throw${used === 1 ? '' : 's'}.${chase}` }),
      tally,
    );
    const actions = h('div', { class: 'sheet-actions stack' });
    if (next) actions.append(h('button', { class: 'btn primary lg', onClick: () => (s.close(), app.go('dynamite', { id: next.id })) }, h('span', { text: 'Next house' })));
    actions.append(h('button', { class: `btn ${next ? 'ghost' : 'primary lg'}`, text: 'Go again', onClick: () => (s.close(), restart()) }));
    actions.append(h('button', { class: 'btn ghost', text: 'The Street', onClick: () => (s.close(), app.go('dynamite-street')) }));
    body.append(actions);
    const s = sheet(body, () => {
      modal = false;
    });
  };

  /** Out of throws: a beat to read it, then straight back in on new throws. No sheet in the way. */
  let failTimer = 0;
  const onFail = (): void => {
    endTouch();
    if (!visiting) store.dynFailed(house, { streak: round.stats.bestCombo, chain: round.stats.chain });
    app.play('fail');
    if (run) {
      run.bust = true;
      const best = store.endRound(run);
      const out = h('div', { class: 'dd-stamp dy-fail', role: 'status' }, h('b', { text: 'OUT OF STICKS' }), h('span', { text: `${house.name} is still standing` }));
      el.append(out);
      failTimer = window.setTimeout(() => {
        out.remove();
        onward(() => showCard(best));
      }, 1900);
      return;
    }
    const pct = Math.round(round.world.demolition() * 100);
    const stamp = h('div', { class: 'dd-stamp dy-fail', role: 'status' }, h('b', { text: 'OUT OF THROWS' }), h('span', { text: `${pct}% of ${Math.round(def.target * 100)}% down. Going again.` }));
    el.append(stamp);
    say(line('fail'), 2200);
    failTimer = window.setTimeout(() => {
      stamp.remove();
      if (!paused) restart();
      else failWaiting = true;
    }, 1900);
  };
  let failWaiting = false;

  const openPause = (): void => {
    if (modal || paused || (run && over(run) && !round.over)) return;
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
          renderer.reducedMotion = sticks.reducedMotion = app.reducedMotion;
          btn.classList.toggle('on', app.save.settings[key]);
          btn.setAttribute('aria-checked', String(app.save.settings[key]));
        },
      });
      return h('div', { class: 'setting-row' }, h('b', { text }), btn);
    };
    let left = false;
    const leave = (go: () => void): void => {
      left = true;
      s.close();
      go();
    };
    // Ending a round cannot be taken back: the button asks once.
    let sure = false;
    const end = h('button', {
      class: 'btn ghost',
      text: 'End the round',
      onClick: () => {
        if (!run || over(run)) return;
        if (!sure) {
          sure = true;
          end.textContent = 'Sure? Tap again to end it';
          return;
        }
        run.bust = true;
        const best = store.endRound(run);
        leave(() => ((held = true), showCard(best)));
      },
    });
    const actions = run ? h(
      'div',
      { class: 'sheet-actions stack' },
      h('button', { class: 'btn primary', text: 'Resume', onClick: () => s.close() }),
      over(run) || round.over ? null : end,
      h('button', { class: 'btn ghost', text: 'Home', onClick: () => leave(() => app.go('dynamite-golf')) }),
    ) : h(
      'div',
      { class: 'sheet-actions stack' },
      h('button', { class: 'btn primary', text: 'Resume', onClick: () => s.close() }),
      h('button', { class: 'btn ghost', text: 'Start this house again', onClick: () => leave(restart) }),
      h('button', { class: 'btn ghost', text: 'The Street', onClick: () => leave(() => app.go('dynamite-street')) }),
      h('button', { class: 'btn ghost', text: 'Home', onClick: () => leave(() => app.go('dynamite-golf')) }),
    );
    const body = h('div', { class: 'sheet-body dd dd-sheet' }, h('h2', { text: 'Paused' }), h('p', { class: 'dd-lede', text: run ? `House ${Math.min(run.houses.length, run.card.length + 1)} of ${run.houses.length} · ${sayPar(toPar(run))}. Going home keeps your place.` : `${house.number} · ${house.name}` }), toggle('Sound', 'sound'), toggle('Vibration', 'haptics'), toggle('Reduce motion', 'reducedMotion'), actions);
    const s = sheet(body, () => {
      paused = false;
      last = performance.now();
      if (failWaiting && !left) restart();
      const go = waiting;
      waiting = null;
      if (go && !left) go();
    });
  };

  /** A new attempt: a standing house, new throws. */
  const restart = (seed = newSeed()): void => {
    endTouch();
    window.clearTimeout(failTimer);
    failWaiting = false;
    document.querySelectorAll('.sheet-wrap').forEach((s) => s.remove());
    el.querySelectorAll('.dd-stamp').forEach((s) => s.remove());
    firstEver = store.dynStart(house, visiting);
    round = build(seed);
    renderer.load(round.world);
    sticks.load(round.world, round.range);
    renderer.snapCamera();
    pending = null;
    hitStop = 0;
    slowmo = 0;
    slowRate = SLOW_RATE;
    swingT = 0;
    finale = false;
    finaleDone = null;
    misses = 0;
    acc = 0;
    modal = false;
    paused = false;
    assist = false;
    comboShown = -1;
    shownPct = -1;
    throwFrom = 0;
    tickStep = 0;
    tellAt = -1;
    gainChip.classList.remove('on', 'pop');
    strikeCall.classList.remove('show');
    for (const p of pops) p.classList.remove('show');
    callUntil = 0;
    for (const n of [callLaunch, callL, callR]) n.classList.remove('on');
    el.classList.remove('celebrate');
    app.play('tap');
    renderCard();
    renderCombo();
    renderBar();
  };

  // --------------------------------------------------------------- loop

  const onHide = (): void => {
    if (document.visibilityState === 'hidden' && !modal && !round.over) openPause();
  };
  document.addEventListener('visibilitychange', onHide);

  /** One batch of what happened, shown, heard and reacted to. */
  const present = (b: { round: RoundEvent[]; sim: SimEvent[] }): void => {
    if (b.sim.length) {
      renderer.ingest(b.sim);
      sticks.ingest(b.sim);
      sounds(b.sim);
    }
    if (b.round.length) react(b.round);
  };

  /** Contact, at once: the crack, the white stick, the starburst, the arc it will fly, the punch. */
  const contact = (hit: Extract<RoundEvent, { t: 'hit' }>): number => {
    const stop = calm() ? 0 : hit.crate ? 0.12 : HIT_STOP[hit.grade];
    sticks.contact(hit.x, hit.y, hit.z, hit.grade, hit.crate, stop);
    // The word lands on the frozen frame, not after it.
    if (hit.crate) readout('SKY HIGH', run && round.cleanCrate ? 'One stroke off' : '', 'pure', onScreen(hit.x, hit.y, hit.z));
    else readout(GRADE_WORD[hit.grade], hit.mult > 1 ? `Combo ×${hit.mult.toFixed(1)}` : hit.grade === 'sliced' ? 'Weak and wide' : '', hit.grade === 'perfect' ? 'pure' : hit.grade, onScreen(hit.x, hit.y, hit.z), hit.err);
    renderCombo();
    const pred = round.prediction;
    if (pred && !hit.crate) sticks.showArc({ pts: pred.pts, end: pred.end, grade: hit.grade });
    renderer.punch(hit.crate ? 4 : PUNCH[hit.grade]);
    if (hit.grade === 'perfect' || hit.crate) {
      app.play('stickCrack', Math.min(1, (hit.combo - 1) / 4));
      app.play('pure', 1);
      app.play('sweet');
      app.buzz([18, 20, 26]);
      flash('rgba(255,246,214,0.42)');
      svg.classList.add('perfect');
      if (!calm()) slow(0.55, 0.38);
    } else if (hit.grade === 'good') {
      app.play('stickCrack', Math.min(1, (hit.combo - 1) / 4));
      app.play('thwack', 0.8);
      app.buzz(14);
    } else {
      app.play('mishit', 1);
      app.buzz(8);
    }
    return stop;
  };

  let raf = 0;
  let last = performance.now();
  let acc = 0;
  const frame = (now: number): void => {
    raf = requestAnimationFrame(frame);
    const realDt = Math.max(0, Math.min(0.05, (now - last) / 1000));
    last = now;
    const w = canvas.clientWidth || window.innerWidth;
    const hh = canvas.clientHeight || window.innerHeight;
    if (renderer.width !== w || renderer.height !== hh) {
      renderer.resize(w, hh);
      renderer.snapCamera();
    }
    const stopped = paused || held;
    let scale = stopped ? 0 : 1;
    // The hit-stop: the world holds on the frame of contact, then the rest lands all at once.
    if (hitStop > 0 && !stopped) {
      hitStop -= realDt;
      scale = 0;
      if (hitStop <= 0 && pending) {
        const b = pending;
        pending = null;
        present(b);
      }
    }
    if (slowmo > 0 && scale > 0) {
      slowmo -= realDt;
      scale *= slowRate;
      if (slowmo <= 0) slowRate = SLOW_RATE;
    }
    acc += realDt * scale;
    let steps = 0;
    let struck: Extract<RoundEvent, { t: 'hit' }> | null = null;
    while (acc >= DT && steps < 12 && !struck) {
      round.step();
      acc -= DT;
      steps++;
      for (const e of round.events) if (e.t === 'hit') struck = e;
      // The assisted swing goes on a fair moment, just inside GOOD: it never earns a perfect.
      const s = round.current[0];
      if (assist && s && round.canSwing && s.age >= s.th.tStar - T.swing.drive - (T.swing.perfect + T.swing.good) / 2) {
        assist = false;
        swing({});
      }
    }
    if (steps >= 12) acc = 0;
    if (steps) {
      const batch = round.drain();
      if (struck) {
        const stop = contact(struck);
        if (stop > 0) {
          hitStop = stop;
          pending = batch;
          acc = 0;
        } else present(batch);
      } else if (batch.round.length || batch.sim.length) present(batch);
    }
    if (swingT > 0) swingT -= realDt * scale;

    // The launcher's tell, beeped on the world clock: two low, one high, then it goes.
    if (tellAt >= 0 && round.phase === 'telegraph') {
      const beat = (round.world.time - tellAt) / (T.launcher.tell / 3);
      while (beeps < 3 && beat >= beeps) {
        app.play('tell', beeps === 2 ? 1 : 0.5);
        beeps++;
      }
    } else if (round.phase !== 'telegraph') tellAt = -1;
    if (round.phase === 'gap' || round.over) sticks.setZone(null);

    if (finale && finaleDone && now - finaleAt > 2400 && (round.world.settled || now - finaleAt > (run ? ROUND_FINALE : 9000))) {
      const done = finaleDone;
      finaleDone = null;
      done();
    }

    if (callUntil && round.world.time > callUntil) {
      callUntil = 0;
      for (const n of [callLaunch, callL, callR]) n.classList.remove('on');
    }
    // The first rounds on the first house: the two lines, the timing one until the first hit.
    const taught = store.data.dynamite.taught;
    const teaching = houseIx === 0 && taught < 3 && !round.over && round.phase !== 'lead';
    coach.classList.toggle('hidden', !teaching);
    if (teaching) {
      const step = taught === 0 ? 0 : 1;
      coach.querySelectorAll('li').forEach((li, i) => li.classList.toggle('now', i === step));
    }
    renderBar();
    sign?.classList.toggle('gone', round.phase !== 'lead');
    if (!briefed && !stopped) {
      briefed = true;
      if (!run) say(def.tee, 3200);
    }

    const tee = golferSpots(round.world.info, 1)[0] as { x: number; z: number };
    const th = round.throwInPlay;
    const zone = th ? zoneOf(th) : null;
    const face = zone ? (Math.atan2(zone.x - tee.x, tee.z - zone.z) * 180) / Math.PI : 0;
    const r = round.range;
    const view: ViewState = {
      phase: swingT > 0 ? 'flight' : 'aim',
      ball: 'driver',
      yaw: face,
      pitch: 10,
      power: swingT > 0 ? (round.plan?.shot?.power ?? 1) : 0.1,
      prediction: null,
      guideFull: false,
      guideStretch: 0,
      golfers: 1,
      inspect: null,
      zoom: false,
      pins: [],
      target: null,
      collapse: null,
      finale: finale && !calm(),
      dynamite: { trapX: r.trapX, planeZ: r.planeZ, ceiling: r.ceiling, apex: { y: T.toss.lob.apex[1], z: (r.tee.z + r.frontZ) / 2 } },
    };
    renderer.update(realDt * scale, view);
    sticks.update(stopped ? 0 : hitStop > 0 ? realDt : realDt * scale, { frozen: hitStop > 0 });
    renderer.render();
  };

  renderCard();
  renderCombo();
  renderBar();
  raf = requestAnimationFrame(frame);

  // Automation hook for the look script and the smoke run.
  (window as unknown as { __dynamite?: unknown }).__dynamite = {
    get round() {
      return round;
    },
    renderer,
    /** Stops time in the world (and starts it again), with no pause sheet: frame-exact screenshots. */
    hold(on: boolean) {
      held = on;
    },
    swing,
    restart,
    /** The stick age at which a perfect swing goes for the throw in the air, and its age now. */
    plan() {
      const s = round.current[0];
      return s && round.canSwing ? { at: s.th.tStar - T.swing.drive, age: s.age } : null;
    },
    /** The world yaw a flick (screen px, from a thumb at ox, oy) would aim at, for the throw in play. */
    yawFor(ox: number, oy: number, dx: number, dy: number) {
      const t = inPlay() ?? round.throwInPlay;
      return t ? yawForFlick(t, ox, oy, dx, dy) : undefined;
    },
    /** Where a world point is on screen (CSS px), for driving the real pointer. */
    screen: (x: number, y: number, z: number) => renderer.project(x, y, z),
    get show() {
      return { finale, hitStop, modal, pct: shownPct };
    },
  };

  const windTimer = window.setInterval(() => {
    if (!document.hidden) app.play('wind', 0.55);
  }, 5000);
  app.play('wind', 0.45);

  return {
    el,
    destroy: () => {
      store.save();
      window.clearInterval(windTimer);
      window.clearTimeout(failTimer);
      window.clearTimeout(captionTimer);
      window.clearTimeout(strikeTimer);
      window.clearTimeout(trailTimer);
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onHide);
      document.removeEventListener('gesturestart', stopGesture);
      document.querySelectorAll('.sheet-wrap').forEach((s) => s.remove());
      sticks.dispose();
      renderer.dispose();
    },
  };
}
