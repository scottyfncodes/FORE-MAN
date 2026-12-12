import type { App, ScreenInstance } from '../../app';
import { h } from '../../ui/dom';
import { ICON } from '../../ui/icons';
import { sheet } from '../../ui/screens/common';
import { dynamiteDef, dynamiteJob, dynamiteSetup, dynamiteStars } from '../game/dynamite';
import { HOUSES, getHouse, type HouseDef } from '../game/houses';
import { DynamiteView } from '../render/dynamite';
import { GolfRenderer, type CollapseView, type Inspection, type ViewState } from '../render/scene';
import { CRATE_REACH, DOUBLE_FROM, STICK_REACH, STREAK_CAP, intercept, type Grade } from '../sim/dynamite';
import { DynamiteRound, type RoundEvent } from '../sim/dynamite-round';
import { MATERIALS } from '../sim/materials';
import { clamp } from '../sim/math';
import { PartState, type Part } from '../sim/parts';
import { DT, golferSpots, isRoofSection, type SimEvent } from '../sim/world';
import { createJuice, starRow } from './hud';

/**
 * Dynamite Golf: sticks of dynamite are thrown across the house and the player drives a ball into
 * them in the air. Holding a thumb down puts up the aimer on the plane the sticks fly in, dragging
 * leads it ahead of the stick, and letting go swings at once, always at full power. The round
 * (sim/dynamite-round.ts) owns the rules; this file reads it, draws the HUD and plays the feedback. Classic's play screen is play.ts; the loud HUD pieces both
 * share are in hud.ts.
 */

/**
 * Every swing is a full one: the ball is at the stick plane in the shortest flight there is, so the
 * lead is the same small step on every throw. The sim still takes a power; the player never sets it.
 */
const POWER = 1;
/** How far above a thumb the aimer sits (px), so the stick it is leading is never under the thumb. */
const thumbLift = (screenH: number): number => clamp(screenH * 0.1, 60, 88);
/** Most sounds started in one frame. */
const SOUND_BUDGET = 7;
/** Hit-stop at contact, seconds of real time. */
const HIT_STOP: Record<Grade, number> = { clipped: 0.09, solid: 0.1, dead: 0.12 };
const SLOW_RATE = 0.3;
const GRADE_WORD: Record<Grade, string> = { dead: 'DEAD CENTER', solid: 'SOLID', clipped: 'CLIPPED' };
/** The load map at the start of a round (s): a look at what carries the roof, then the first call. */
const LOAD_FLASH = 1.5;

const newSeed = (): number => (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;

export function dynamitePlayScreen(app: App, params: Record<string, string>): ScreenInstance {
  const store = app.golf;
  const asked = getHouse(params.id ?? '');
  const house: HouseDef = asked && store.dynOpen(asked.id) ? asked : store.dynHouse;
  const def = dynamiteDef(house);
  const houseIx = HOUSES.indexOf(house);
  const calm = (): boolean => app.reducedMotion;

  let firstEver = store.dynStart(house);
  const tallScreen = (): boolean => window.innerHeight > window.innerWidth * 1.15;
  const shortScreen = (): boolean => window.innerWidth > window.innerHeight && window.innerHeight <= 540;
  const build = (seed: number): DynamiteRound => new DynamiteRound(dynamiteSetup(house, seed, { firstEver, lead: LOAD_FLASH, tall: tallScreen(), short: shortScreen() }));
  let round = build(params.seed ? Number(params.seed) : newSeed());

  const lowPower = (navigator.hardwareConcurrency ?? 8) <= 4;
  const canvas = h('canvas', { class: 'golf-canvas', 'aria-label': 'The house, the two traps and the tee. Hold to aim, lead the stick, let go to swing.' });
  const renderer = new GolfRenderer(canvas, round.world, { lowPower, reducedMotion: app.reducedMotion });
  const sticks = new DynamiteView(renderer, round.world, round.range);

  // ------------------------------------------------------------- state

  /** Where the aimer sits on the stick plane. */
  const aim = { x: 0, y: 3 };
  /** The thumb that holds the aimer: where it is (CSS px) and how far above it the aimer rides. */
  let drag: { id: number; x: number; y: number; lift: number } | null = null;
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
  let collapseView: CollapseView | null = null;
  let collapseWant: CollapseView | null = null;
  let collapseAt = 0;
  let finale = false;
  let finaleAt = 0;
  let finaleDone: (() => void) | null = null;
  /** Stick and bottle blasts since the last throw: the second one on is a chain. */
  let booms = 0;
  let misses = 0;
  const landed = new Set<number>();
  /** The load map at the start of the round. */
  const loadMap: Inspection = { version: 1, patch: [], sure: [], chained: [], at: null };

  // --------------------------------------------------------------- HUD

  const pauseBtn = h('button', { class: 'dd-icon', 'aria-label': 'Pause', html: ICON.pause, onClick: () => openPause() });
  const titleEl = h('div', { class: 'dd-hud-title' });
  const objText = h('span', { class: 'dd-obj-text' });
  const objCount = h('b', { class: 'dd-obj-count' });
  const roofBar = h('div', { class: 'dd-roof-bar', role: 'progressbar', 'aria-valuemin': '0' });
  const card = h('div', { class: 'dd-card' }, titleEl, h('div', { class: 'dd-obj' }, objText, objCount), roofBar);
  // The fuse: one length for each hit in a row, burning from the left. The notch is where doubles start.
  const fuseCount = h('b', { text: '0' });
  const fusePips = h('span', { class: 'dy-fuse-cord', 'aria-hidden': 'true' }, ...Array.from({ length: STREAK_CAP }, (_, i) => h('i', { class: i === DOUBLE_FROM - 1 ? 'notch' : '' })));
  const fuse = h('div', { class: 'dy-fuse', role: 'status', 'aria-label': 'Hits in a row: 0' }, h('span', { class: 'dy-fuse-label', text: 'Fuse' }), fuseCount, fusePips);
  const top = h('header', { class: 'dd-top' }, pauseBtn, card, fuse);

  const legend = h('div', { class: 'dd-legend hidden', role: 'status' }, h('div', { class: 'dd-legend-row' }, h('span', { text: 'Load' }), h('i', { class: 'dd-legend-ramp', 'aria-hidden': 'true' }), h('span', { text: 'At its limit' })));
  const caption = h('p', { class: 'dd-caption', 'aria-live': 'polite' });
  // Screen readers and switch controls have no thumb to aim with: this swings at the stick in the air.
  const swingBtn = h('button', {
    class: 'dd-sr',
    text: 'Swing',
    onClick: () => {
      const s = round.current.find((k) => k.alive && !k.loose);
      if (!s) return;
      const at = intercept(s.th, s.age, POWER);
      swing(at.x, at.y);
    },
  });
  const bottom = h('div', { class: 'dd-bottom' }, caption, legend, swingBtn);

  // The call: FORE on the side the stick comes from, at the height of that trap's arm.
  const callL = h('div', { class: 'dy-call l', 'aria-hidden': 'true' }, h('b'));
  const callR = h('div', { class: 'dy-call r', 'aria-hidden': 'true' }, h('b'));
  const callSr = h('p', { class: 'dd-sr', role: 'status' });
  // The first round's two lines. The one that applies right now is the bright one.
  const coach = h('ol', { class: 'dy-coach hidden', 'aria-label': 'How to swing' }, h('li', { text: 'Hold and aim ahead', 'data-n': '1' }), h('li', { text: 'Let go', 'data-n': '2' }));

  const SVGNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('class', 'dd-pull dy-aim');
  svg.setAttribute('aria-hidden', 'true');
  const mk = (tag: string, cls: string, attrs: Record<string, number> = {}): SVGElement => {
    const n = document.createElementNS(SVGNS, tag);
    n.setAttribute('class', cls);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    return n;
  };
  // The aimer: a ring as wide as a hit reaches, open in the middle so the stick shows through it,
  // four ticks to find it at a glance, and a thin tether down to the thumb that holds it.
  const tether = mk('line', 'dy-tether');
  const reticle = mk('g', 'dy-reticle');
  const rimCircle = mk('circle', 'dy-reticle-rim');
  const ringCircle = mk('circle', 'dy-reticle-ring');
  const ticks = [0, 1, 2, 3].map(() => [mk('line', 'dy-reticle-rim'), mk('line', 'dy-reticle-ring')] as const);
  const pip = mk('circle', 'dy-reticle-pip', { r: 2.5 });
  reticle.append(rimCircle, ...ticks.map(([a]) => a), ringCircle, ...ticks.map(([, b]) => b), pip);
  svg.append(tether, reticle);
  const strikeCall = h('div', { class: 'dd-strike', 'aria-live': 'polite' });

  const el = h('main', { class: 'screen golf-play dd dy' }, canvas, svg, strikeCall, callL, callR, callSr, coach, top, bottom);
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
      crate ? h('span', { class: 'dd-down', text: 'Crate' }) : h('span', { class: `dd-down${left <= 1 ? ' last' : ''}` }, `${left} `, h('span', { class: 'dd-down-word', text: `throw${left === 1 ? '' : 's'} ` }), 'left'),
    );
    const { total } = round.roof;
    const down = Math.min(total, landed.size);
    if (crate) objText.textContent = `Done in ${round.stats.throws}.`;
    else objText.replaceChildren(`${dynamiteJob(house)} · `, h('span', { class: 'dd-nowrap', text: `par ${def.par}` }));
    objCount.textContent = `${down}/${total}`;
    if (roofBar.childElementCount !== total) roofBar.replaceChildren(...Array.from({ length: total }, (_, i) => h('i', { class: i < def.roof ? 'need' : '' })));
    roofBar.querySelectorAll('i').forEach((seg, i) => seg.classList.toggle('down', i < down));
    roofBar.setAttribute('aria-valuemax', String(total));
    roofBar.setAttribute('aria-valuenow', String(down));
    roofBar.setAttribute('aria-label', `${down} of ${total} roof sections down. The job needs ${def.roof}.`);
    card.classList.toggle('done', crate);
  };

  let fuseShown = -1;
  const renderFuse = (): void => {
    const n = round.streak;
    if (n === fuseShown) return;
    const grew = n > fuseShown;
    fuseShown = n;
    fuseCount.textContent = String(n);
    fuse.setAttribute('aria-label', `Hits in a row: ${n}`);
    fusePips.querySelectorAll('i').forEach((p, i) => p.classList.toggle('lit', i < Math.min(n, STREAK_CAP)));
    fuse.classList.toggle('hot', n >= DOUBLE_FROM);
    fuse.classList.toggle('out', n === 0);
    if (grew && n > 0) {
      fuse.classList.remove('tick');
      void fuse.offsetWidth;
      fuse.classList.add('tick');
    }
  };

  /** The readout near the tee: the grade and the streak on a hit, EARLY or LATE on a miss. */
  let strikeTimer = 0;
  const readout = (word: string, sub: string, tone: 'pure' | 'early' | 'late' | 'plain', tick?: number): void => {
    const kids: Array<HTMLElement | null> = [h('b', { text: word }), sub ? h('span', { class: 'dd-strike-sub', text: sub }) : null];
    if (tick !== undefined) {
      // The strip: the band in the middle is a hit, the tick is where this swing fell.
      const mark = h('i', { class: 'dd-strike-tick' });
      mark.style.left = `${50 + clamp(tick, -1, 1) * 50}%`;
      const bandEl = h('i', { class: 'dd-strike-band' });
      bandEl.style.width = '18%';
      kids.push(h('span', { class: 'dd-strike-strip', 'aria-hidden': 'true' }, bandEl, mark));
    }
    strikeCall.replaceChildren(...kids.filter((k): k is HTMLElement => !!k));
    strikeCall.className = `dd-strike dy-strike ${tone}`;
    const host = el.getBoundingClientRect();
    const wide = host.width || window.innerWidth;
    const tall = host.height || window.innerHeight;
    // Over the lawn in front of the tee: clear of the sticks' plane and of the thumb.
    const side = wide > tall && tall <= 540;
    strikeCall.style.left = `${wide / 2}px`;
    strikeCall.style.top = `${tall - (side ? 64 : 150)}px`;
    void strikeCall.offsetWidth;
    strikeCall.classList.add('show');
    window.clearTimeout(strikeTimer);
    strikeTimer = window.setTimeout(() => strikeCall.classList.remove('show'), tone === 'pure' || tone === 'plain' ? 1100 : 1700);
  };

  let callUntil = 0;
  const showCall = (side: -1 | 0 | 1, crate: boolean): void => {
    const word = crate ? 'CRATE' : 'FORE';
    for (const [node, s] of [
      [callL, -1],
      [callR, 1],
    ] as const) {
      const on = side === 0 || side === s;
      node.classList.remove('on');
      if (!on) continue;
      (node.firstChild as HTMLElement).textContent = word;
      node.style.top = `${clamp(sticks.trapScreenY(s) - 78, 96, (renderer.height || window.innerHeight) - 150)}px`;
      void node.offsetWidth;
      node.classList.add('on');
      node.classList.toggle('crate', crate);
    }
    callSr.textContent = crate ? 'The crate. One free swing.' : side === 0 ? 'Fore. One from each side.' : `Fore. From the ${side < 0 ? 'left' : 'right'}.`;
    // It stays up through the wind-up and a moment into the flight, on the world's clock.
    callUntil = round.world.time + (crate ? 1.6 : 1);
  };

  // ------------------------------------------------------------ the aimer

  const blocked = (): boolean => paused || modal || round.over || finale;

  /** Where a screen point lands on the plane the sticks fly in. */
  const plant = (sx: number, sy: number): void => {
    const rect = canvas.getBoundingClientRect();
    const r = renderer.ray(sx - rect.left, sy - rect.top);
    const z = round.range.planeZ;
    if (Math.abs(r.dz) < 1e-6) return;
    const t = (z - r.oz) / r.dz;
    if (t <= 0) return;
    aim.x = clamp(r.ox + r.dx * t, -round.range.trapX - 1.5, round.range.trapX + 1.5);
    aim.y = clamp(r.oy + r.dy * t, 0.2, round.range.ceiling + 2);
  };

  /** The aimer, drawn where the aim really is (it can be held at the edge of the lot), sized to the reach. */
  const drawAim = (): void => {
    if (!drag) return;
    const z = round.range.planeZ;
    const at = renderer.project(aim.x, aim.y, z);
    const side = renderer.project(aim.x + (round.crate ? CRATE_REACH : STICK_REACH), aim.y, z);
    if (!at || !side) return;
    const rect = canvas.getBoundingClientRect();
    const cx = at.x + rect.left;
    const cy = at.y + rect.top;
    const r = clamp(Math.abs(side.x - at.x), 16, 46);
    svg.classList.add('on');
    reticle.setAttribute('transform', `translate(${cx.toFixed(1)} ${cy.toFixed(1)})`);
    for (const c of [rimCircle, ringCircle]) c.setAttribute('r', r.toFixed(1));
    ticks.forEach((pair, i) => {
      const dx = [0, 1, 0, -1][i] as number;
      const dy = [-1, 0, 1, 0][i] as number;
      for (const t of pair) {
        t.setAttribute('x1', (dx * (r + 3)).toFixed(1));
        t.setAttribute('y1', (dy * (r + 3)).toFixed(1));
        t.setAttribute('x2', (dx * (r + 11)).toFixed(1));
        t.setAttribute('y2', (dy * (r + 11)).toFixed(1));
      }
    });
    // The tether runs from the thumb to the bottom of the ring. With no lift (a mouse) there is none.
    const gap = Math.hypot(drag.x - cx, drag.y - cy);
    const show = gap > r + 14;
    tether.classList.toggle('hidden', !show);
    if (show) {
      const k = (gap - r - 4) / gap;
      tether.setAttribute('x1', String(drag.x));
      tether.setAttribute('y1', String(drag.y));
      tether.setAttribute('x2', (drag.x + (cx - drag.x) * k).toFixed(1));
      tether.setAttribute('y2', (drag.y + (cy - drag.y) * k).toFixed(1));
    }
    // Nothing in the air to swing at yet (or the ball is already away): the aimer waits, dimmed.
    svg.classList.toggle('wait', !round.canSwing);
  };

  const endAim = (): void => {
    drag = null;
    svg.classList.remove('on', 'wait');
    el.classList.remove('pulling');
  };

  /** The swing: straight to the round, in the same task as the release. Nothing waits on a frame. */
  const swing = (x: number, y: number): boolean => {
    if (blocked() || hitStop > 0 || !round.swing(x, y, POWER)) return false;
    swingT = 0.45;
    app.play('driverPing', 1);
    app.buzz(8);
    return true;
  };

  const follow = (ev: PointerEvent): void => {
    if (!drag) return;
    drag.x = ev.clientX;
    drag.y = ev.clientY;
    plant(ev.clientX, ev.clientY - drag.lift);
  };

  canvas.addEventListener('pointerdown', (ev) => {
    if (drag || blocked()) return;
    canvas.setPointerCapture(ev.pointerId);
    // A thumb or a pen hides what is under it, so the aimer rides above it; a mouse aims where it points.
    const lift = ev.pointerType === 'mouse' ? 0 : thumbLift(renderer.height || window.innerHeight);
    drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, lift };
    follow(ev);
    el.classList.add('pulling');
    app.buzz(6);
    drawAim();
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!drag || drag.id !== ev.pointerId) return;
    follow(ev);
    drawAim();
  });
  canvas.addEventListener('pointerup', (ev) => {
    if (!drag || drag.id !== ev.pointerId) return;
    follow(ev);
    endAim();
    swing(aim.x, aim.y);
  });
  canvas.addEventListener('pointercancel', (ev) => {
    if (drag && drag.id === ev.pointerId) endAim();
  });
  const onKey = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape') openPause();
  };
  window.addEventListener('keydown', onKey);
  // Nothing on this screen scrolls or zooms: aiming must never turn into a page gesture.
  const stopTouch = (ev: TouchEvent): void => {
    if (ev.cancelable && !(ev.target as HTMLElement).closest('.sheet-wrap')) ev.preventDefault();
  };
  el.addEventListener('touchmove', stopTouch, { passive: false });
  const stopGesture = (ev: Event): void => ev.preventDefault();
  document.addEventListener('gesturestart', stopGesture);

  // ------------------------------------------------------------ feedback

  const sectionDown = (part: number, x: number, y: number, z: number, heard = true): void => {
    if (landed.has(part)) return;
    landed.add(part);
    const { total } = round.roof;
    if (heard) {
      app.play('sectionThud', Math.min(1, 0.6 + landed.size / Math.max(1, total)));
      renderer.sectionLanded(x, y, z);
      app.buzz(18);
    }
    app.play('jobTick', Math.min(1, landed.size / Math.max(1, total)));
    renderCard();
    const seg = roofBar.children[landed.size - 1] as HTMLElement | undefined;
    if (seg) {
      seg.classList.remove('tick');
      void seg.offsetWidth;
      seg.classList.add('tick');
    }
  };
  const syncSections = (): void => {
    for (const p of round.world.parts) if (isRoofSection(p) && p.state !== PartState.Intact && !landed.has(p.id)) sectionDown(p.id, p.x, p.y, p.z, false);
  };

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
    for (const e of events) {
      switch (e.t) {
        case 'toss':
          app.play('trapSnap', e.crate ? 1 : 0.8);
          break;
        case 'skip':
          play('thump', 0.5);
          break;
        case 'dud':
          app.play('dud', e.crate ? 1 : 0.8);
          app.buzz(10);
          break;
        case 'hit': {
          const p = P[e.part] as Part;
          if (p.kind === 'glass' || e.broke) break;
          play(MATERIALS[p.mat].sound === 'soft' || MATERIALS[p.mat].sound === 'leaf' ? 'thump' : 'crack', Math.min(1, e.speed / 30) * 0.6, variant(p));
          break;
        }
        case 'break': {
          const p = P[e.part] as Part;
          if (isRoofSection(p)) sectionDown(p.id, e.x, e.y, e.z);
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
          if (e.roof && !finale) {
            const size = e.count + e.roof * 30;
            collapseWant = { x: e.x, y: e.y, z: e.z, size: Math.max(size, collapseWant?.size ?? 0) };
            if (!calm()) renderer.fx.shake = Math.min(1, renderer.fx.shake + 0.2 + Math.min(0.3, size / 300));
          } else if (e.count > 30) rattle();
          break;
        case 'land':
          if (isRoofSection(P[e.part] as Part)) sectionDown(e.part, e.x, e.y, e.z);
          else if (e.speed > 5) play('impact', Math.min(0.8, e.speed / 14));
          break;
        case 'blast': {
          booms++;
          const stick = e.stick !== undefined;
          const crate = e.grade === 'crate';
          if (stick) app.play('dynamite', crate ? 1 : e.grade === 'clipped' ? 0.6 : e.grade === 'dead' ? 0.95 : 0.8);
          else app.play('detonate', 1, 'heavy');
          // The heavy one: the blast itself, in the hand.
          app.buzz(crate ? [60, 40, 90] : stick ? [45, 25, 30] : 30);
          flash(crate ? 'rgba(255,236,170,0.55)' : e.grade === 'dead' ? 'rgba(255,240,200,0.36)' : 'rgba(255,170,70,0.26)');
          rattle(crate || e.grade === 'dead' || booms > 1);
          if (!calm()) {
            // Time slows for the ones worth watching: dead centre, both sticks of a double, a chain.
            if (crate) slow(1.2, 0.25);
            else if (booms > 1) slow(0.45 + Math.min(3, booms) * 0.15, 0.3);
            else if (e.grade === 'dead') slow(0.45, 0.3);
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
  const line = (kind: 'miss' | 'chain' | 'fail' | 'three' | 'two' | 'one' | 'crate'): string => {
    const lines = {
      miss: ['It was right there.', 'The house thanks you for the window.', 'Swing at the stick. The stick.', 'Closer than the last one. Barely.'],
      chain: ['That is the idea.', 'Now you are just showing off.', 'I felt that one in my teeth.'],
      fail: ['Out of sticks. The house is still laughing.', 'Still standing. Same again, different throws.', 'They are easier to hit low. Worth more, too.'],
      three: ['That will play.', 'Do not let it go to your head.', 'I would have ducked. Glad you did not.'],
      two: ['Par. Nobody ever bought a round for par.', 'Down is down. Could be prettier.'],
      one: ['Ugly. It counts.', 'We do not have to tell anybody how many that took.'],
      crate: ['One free swing. Make it loud.', 'The whole crate. Do not think about it.'],
    }[kind];
    return lines[quips++ % lines.length] as string;
  };

  /** What the round decided this frame: the calls, the hits and misses, the end. */
  const react = (events: RoundEvent[]): void => {
    for (const e of events) {
      switch (e.t) {
        case 'telegraph':
          booms = 0;
          sticks.telegraph(e.side, e.crate);
          app.play('fore', e.crate ? 1 : 0.85);
          showCall(e.side, e.crate);
          if (e.crate) say(line('crate'), 2400);
          renderCard();
          break;
        case 'hit': {
          if (e.crate) {
            readout('SKY HIGH', '', 'pure');
            break;
          }
          const both = e.double && round.current.every((s) => !s.alive || s.fuse >= 0);
          readout(both ? 'BOTH' : GRADE_WORD[e.grade], e.streak >= 2 ? `${e.streak} in a row` : '', e.grade === 'clipped' ? 'plain' : 'pure');
          renderFuse();
          if (houseIx === 0) store.dynTaught();
          coach.classList.add('hidden');
          break;
        }
        case 'miss':
          misses++;
          readout(e.timing === 'early' ? 'EARLY' : 'LATE', `by ${e.by < 0.095 ? e.by.toFixed(2) : e.by.toFixed(1)} s`, e.timing, (e.timing === 'early' ? -1 : 1) * Math.min(1, 0.2 + e.by / 0.5));
          renderFuse();
          // The caddie has something to say about every third one.
          if (misses % 3 === 0) say(line('miss'));
          break;
        case 'unhit':
          renderFuse();
          break;
        case 'chain':
          if (e.n >= 3) {
            shout(`CHAIN OF ${e.n}`, e.n >= 4 ? 'gold' : 'hot', '', 'chain');
            app.play(e.n >= 4 ? 'earned' : 'bonus');
            if (e.n >= 4) say(line('chain'));
          }
          break;
        case 'job':
          renderCard();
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
    const used = round.stats.throws;
    const stars = dynamiteStars(house, used);
    const next = store.dynComplete(house, { used, stars, streak: round.stats.bestStreak, chain: round.stats.chain });
    const fireworks = round.fireworks;
    endAim();
    finale = true;
    finaleAt = performance.now();
    collapseView = collapseWant = null;
    round.hold = false;
    app.play('rumble', 1);
    app.play('houseDown');
    app.buzz([30, 60, 30, 60, 40]);
    if (!calm()) {
      slow(fireworks ? 1.2 : 0.7, 0.3);
      renderer.fx.shake = Math.min(1, renderer.fx.shake + 0.5);
    }
    finaleDone = () => {
      syncSections();
      el.classList.add('celebrate');
      const word = fireworks ? (stars === 3 ? 'SKY HIGH' : 'ROOF IS DOWN') : stars === 3 ? 'ROOF IS DOWN' : 'DOWN. QUIETLY.';
      const stamp = h('div', { class: `dd-stamp${fireworks && stars >= 2 ? ' gold' : ''}`, 'aria-hidden': 'true' }, h('b', { text: word }), h('span', { text: house.name }));
      el.append(stamp);
      app.play('total');
      // A missed crate still brings the house down. It just does it without the fireworks.
      if (fireworks) {
        confetti(stars === 3 ? 90 : stars === 2 ? 55 : 30);
        flash('rgba(255,214,102,0.5)');
        rattle(true);
        if (stars === 3) window.setTimeout(() => (app.play('earned'), confetti(60)), 700);
      }
      window.setTimeout(() => {
        stamp.remove();
        el.classList.remove('celebrate');
        showDone(next, stars);
      }, 1700);
    };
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
      h('dt', { text: 'Dead centers' }),
      h('dd', { text: String(s0.dead) }),
      h('dt', { text: 'Best streak' }),
      h('dd', { text: String(s0.bestStreak) }),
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
    endAim();
    syncSections();
    store.dynFailed(house, { streak: round.stats.bestStreak, chain: round.stats.chain });
    app.play('fail');
    const { down } = round.roof;
    const stamp = h('div', { class: 'dd-stamp dy-fail', role: 'status' }, h('b', { text: 'OUT OF THROWS' }), h('span', { text: `${down} of ${def.roof} down. Going again.` }));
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
    if (modal || paused) return;
    endAim();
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
    const actions = h(
      'div',
      { class: 'sheet-actions stack' },
      h('button', { class: 'btn primary', text: 'Resume', onClick: () => s.close() }),
      h('button', { class: 'btn ghost', text: 'Start this house again', onClick: () => leave(restart) }),
      h('button', { class: 'btn ghost', text: 'The Street', onClick: () => leave(() => app.go('dynamite-street')) }),
      h('button', { class: 'btn ghost', text: 'Home', onClick: () => leave(() => app.go('title')) }),
    );
    const body = h('div', { class: 'sheet-body dd dd-sheet' }, h('h2', { text: 'Paused' }), h('p', { class: 'dd-lede', text: `${house.number} · ${house.name}` }), toggle('Sound', 'sound'), toggle('Vibration', 'haptics'), toggle('Reduce motion', 'reducedMotion'), actions);
    const s = sheet(body, () => {
      paused = false;
      last = performance.now();
      if (failWaiting && !left) restart();
    });
  };

  /** A new attempt: a standing house, new throws. */
  const restart = (seed = newSeed()): void => {
    endAim();
    window.clearTimeout(failTimer);
    failWaiting = false;
    document.querySelectorAll('.sheet-wrap').forEach((s) => s.remove());
    el.querySelectorAll('.dd-stamp').forEach((s) => s.remove());
    firstEver = store.dynStart(house);
    round = build(seed);
    renderer.load(round.world);
    sticks.load(round.world, round.range);
    renderer.snapCamera();
    landed.clear();
    pending = null;
    hitStop = 0;
    slowmo = 0;
    slowRate = SLOW_RATE;
    swingT = 0;
    collapseView = collapseWant = null;
    finale = false;
    finaleDone = null;
    booms = 0;
    misses = 0;
    acc = 0;
    modal = false;
    paused = false;
    fuseShown = -1;
    strikeCall.classList.remove('show');
    callUntil = 0;
    callL.classList.remove('on');
    callR.classList.remove('on');
    el.classList.remove('celebrate');
    app.play('tap');
    renderCard();
    renderFuse();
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
    // The hit-stop: the world holds on the frame of contact, then the blast lands all at once.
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
    }
    if (steps >= 12) acc = 0;
    if (steps) {
      const batch = round.drain();
      if (struck) {
        // Contact, at once: the crack, the white stick, the starburst. Pitch climbs with the streak.
        const stop = calm() ? 0 : struck.crate ? 0.12 : HIT_STOP[struck.grade];
        sticks.contact(struck.x, struck.y, struck.z, struck.grade, struck.crate, stop);
        app.play('stickCrack', Math.min(1, (struck.streak - 1) / STREAK_CAP));
        app.buzz(14);
        if (stop > 0) {
          hitStop = stop;
          pending = batch;
          acc = 0;
        } else present(batch);
      } else if (batch.round.length || batch.sim.length) present(batch);
    }
    if (swingT > 0) swingT -= realDt * scale;

    // The collapse camera only ever leaves between throws, and the next call waits for it to be back.
    const between = round.phase === 'gap' || round.phase === 'settle';
    if (collapseWant && between && !calm() && !finale) {
      collapseView = collapseWant;
      collapseAt = now;
      slow(Math.min(1.1, 0.3 + collapseWant.size / 220), Math.max(0.25, 0.5 - collapseWant.size / 500));
    }
    collapseWant = null;
    if (collapseView && (now - collapseAt > 1900 || (round.world.activeDebris === 0 && now - collapseAt > 800))) collapseView = null;
    round.hold = !!collapseView || (between && !calm() && !renderer.atTee());
    el.classList.toggle('cam', !!collapseView || (finale && !calm()));
    if (finale && finaleDone && now - finaleAt > 2400 && (round.world.settled || now - finaleAt > 9000)) {
      const done = finaleDone;
      finaleDone = null;
      done();
    }

    if (callUntil && round.world.time > callUntil) {
      callUntil = 0;
      callL.classList.remove('on');
      callR.classList.remove('on');
    }
    const lead = round.phase === 'lead';
    legend.classList.toggle('hidden', !lead);
    el.classList.toggle('inspecting', lead);
    // The first round ever: the two lines, until the first hit.
    const teaching = houseIx === 0 && store.data.dynamite.taught === 0 && !round.over && !lead;
    coach.classList.toggle('hidden', !teaching);
    if (teaching) {
      const step = drag ? 1 : 0;
      coach.querySelectorAll('li').forEach((li, i) => li.classList.toggle('now', i === step));
    }
    if (drag) drawAim();

    const tee = golferSpots(round.world.info, 1)[0] as { x: number; z: number };
    const view: ViewState = {
      phase: swingT > 0 ? 'flight' : 'aim',
      ball: 'driver',
      yaw: drag || swingT > 0 ? (Math.atan2(aim.x - tee.x, tee.z - round.range.planeZ) * 180) / Math.PI : 0,
      pitch: 10,
      power: drag || swingT > 0 ? POWER : 0.1,
      prediction: null,
      guideFull: false,
      guideStretch: 0,
      golfers: 1,
      inspect: lead ? loadMap : null,
      zoom: false,
      pins: [],
      target: null,
      collapse: collapseView,
      finale: finale && !calm(),
      dynamite: { trapX: round.range.trapX, planeZ: round.range.planeZ, ceiling: round.range.ceiling },
    };
    renderer.update(realDt * scale, view);
    sticks.update(stopped ? 0 : hitStop > 0 ? realDt : realDt * scale, { frozen: hitStop > 0 });
    renderer.render();
  };

  renderCard();
  renderFuse();
  raf = requestAnimationFrame(frame);

  // Automation hook for the look script and the smoke run.
  (window as unknown as { __dynamite?: unknown }).__dynamite = {
    get round() {
      return round;
    },
    renderer,
    aim,
    /** Stops time in the world (and starts it again), with no pause sheet: frame-exact screenshots. */
    hold(on: boolean) {
      held = on;
    },
    swing,
    restart,
    /** Where to hold the aimer right now to meet the stick in the air, or null. */
    plan() {
      const s = round.current.find((k) => k.alive && !k.loose);
      return s ? intercept(s.th, s.age, POWER) : null;
    },
    /** How far above the touch the aimer rides for a thumb at this screen size (px). */
    get lift() {
      return thumbLift(renderer.height || window.innerHeight);
    },
    /** Where a point on the stick plane is on screen (CSS px), for driving the real pointer. */
    screen: (x: number, y: number) => renderer.project(x, y, round.range.planeZ),
    get show() {
      return { finale, hitStop, collapse: collapseView, landed: landed.size, modal };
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
