import type { App, ScreenInstance } from '../../app';
import { h } from '../../ui/dom';
import { ICON } from '../../ui/icons';
import { sheet } from '../../ui/screens/common';
import { isCancel, pullFrom } from '../game/controls';
import { holeInPlay, roundToPar, scoreName, untouched, type GolfRound, type RoundId } from '../game/course';
import { TIPPING, courseOf, getCourse, getHole, holeLevel, type HoleDef } from '../game/holes';
import { HOUSES, getHouse, hiddenBalls, houseLevel, houseStars, roofJob, teaches, type HouseDef } from '../game/houses';
import { TEMPO, pulseAt, strikeAt } from '../game/tempo';
import { TAG_LABEL, TAG_ORDER, type ShotTag, type Tier } from '../game/quality';
import { SPECIALS, stash, type SpecialId } from '../game/rewards';
import { ESCALATE_AFTER, EXPLAIN_NOTHING, aimFace, caddieArea, explainLine, holeLine, judgeLine, lean, pointLine, pointLit, surest, type CaddieMode, type Judged } from '../game/caddie';
import { impactView, inspectNote, inspectSteps, pickTarget, reachableWeakPointsSteps, shotAt, type AimedShot, type CaddieSpot, type InspectView } from '../game/solve';
import { moodFor } from '../../foreman/render/mood';
import { GolfRenderer, type CollapseView, type Inspection, type ViewState } from '../render/scene';
import { crossing, predict, type Prediction } from '../sim/aim';
import { BALLS, BALL_ORDER, type BallId } from '../sim/balls';
import { CAMPAIGN, POWERUPS, SANDBOX, getLevel, objectiveText, type LevelDef, type Objective, type PowerUpId } from '../sim/levels';
import { MATERIALS } from '../sim/materials';
import { PartState, type Part } from '../sim/parts';
import { SCORING, Session, type ShotReport } from '../sim/session';
import { STRIKE, strikeEffect } from '../sim/strike';
import { DT, World, isRoofSection, type ShotMods, type SimEvent } from '../sim/world';
import { fmtPar, sayPar } from '../game/round';
import { bigScore, golfCard, said } from './card';
import { createPutt, puttLine, rollOf, teeSign, type Putt } from './hole-hud';
import { createJuice, starRow } from './hud';
import { GICON, ballSwatch } from './icons';
import { at, playtestFlags, playtestLog, summarize, type HouseSummary } from './playtest';

/**
 * The play screen for every mode: a hole of golf (a round, or a hole on its
 * own), a Classic house, the Daily Demo, the sandbox and the challenges. Press anywhere and pull back to aim and
 * set power; let go to shoot. Everything that changes the game goes through
 * Session; this file reads it, draws the HUD and plays the feedback.
 */

type Kind = 'hole' | 'house' | 'daily' | 'sandbox' | 'challenge';

const POWERUP_ORDER: PowerUpId[] = ['drive', 'ricochet', 'precision', 'golfers'];
/** Most sounds started in one frame: a collapse should rumble, not machine-gun. */
const SOUND_BUDGET = 7;
/** A chain this size gets the counter and a line under the headline. */
const CHAIN_SHOW = 5;
/** How long the aim has to rest before Inspect's forecast and its line catch up with it. */
const SETTLE_MS = 100;
/** The slice of each frame the forecast and the caddie's search may use, so aiming stays smooth. */
const FRAME_SLICE_MS = 6;
/** A pull at least this hard counts as all the way, for the judging caddie's full-pull aside. */
const FULL_PULL = 0.97;
/** Slow motion runs the world at this share of real time, unless a collapse asks for slower. */
const SLOW_RATE = 0.3;
/** Past the teaching houses the guide shows only this much of the flight (m): a start line and a height. */
const GUIDE_STRETCH = 8.5;
/** The pull ring (px): the power arc's radius, and the sweet-spot band's, outside it. */
const RING_R = 30;
const BAND_R = 46;
/** How far out the pulse starts (px beyond the band), half a beat before it meets it. */
const PULSE_RUN = 50;
/** Wind as the readout gives it: m/s² on the ball to miles per hour on the range. */
const MPH_PER = 4.5;

/** A shot the player has lined up, as the judging caddie reads it: where, how hard, which ball, which power-ups, on which house. */
interface Proposal {
  x: number;
  y: number;
  z: number;
  pull: number;
  ball: BallId;
  rev: number;
  mods: ShotMods;
}

function levelFor(id: string): LevelDef {
  if (id === 'sandbox') {
    const balls: LevelDef['balls'] = {};
    for (const b of SPECIALS) balls[b] = Infinity;
    return { ...SANDBOX, balls };
  }
  return getLevel(id);
}

/** Parts to pin for an objective: the things the player has to hit. */
function pinsFor(session: Session): number[] {
  const P = session.world.parts;
  const out: number[] = [];
  for (const o of session.level.objectives) {
    if (o.kind === 'target') for (const p of P) if (p.tags.includes(o.tag)) out.push(p.id);
    if (o.kind === 'collapse' && o.what === 'porch') for (const p of P) if (p.kind === 'column' && p.tags.includes('porch') && p.state === PartState.Intact) out.push(p.id);
    if (o.kind === 'collapse' && o.what === 'chimney') {
      const base = P.filter((p) => p.tags.includes('chimney') && p.kind === 'brick' && p.state === PartState.Intact).sort((a, b) => a.y - b.y)[0];
      if (base) out.push(base.id);
    }
  }
  return out.slice(0, 6);
}

const fmt = (n: number): string => Math.round(n).toLocaleString('en-US');

export function golfPlayScreen(app: App, params: Record<string, string>): ScreenInstance {
  const store = app.golf;
  const econ = store.data.economy;
  // Golf: the hole a round is on, or one hole by itself.
  const roundId: RoundId | null = params.course === 'daily' || getCourse(params.course ?? '') ? (params.course as RoundId) : null;
  const round: GolfRound | null = roundId ? (store.golfRound(roundId) ?? store.teeOff(roundId)) : null;
  const hole: HoleDef | undefined = round ? holeInPlay(round) : getHole(params.hole ?? '');
  const course = hole ? courseOf(hole.id) : undefined;
  const holeNo = !hole ? 0 : round ? round.card.length + 1 : course!.holes.indexOf(hole) + 1;
  const asked = getHouse(params.id ?? '');
  // A house that is not open yet sends the player to the one they are on.
  const houseDef: HouseDef | undefined = hole ? undefined : asked ? (store.houseOpen(asked.id) ? asked : store.currentHouse) : params.id ? undefined : store.currentHouse;
  const id = hole?.id ?? houseDef?.id ?? params.id ?? 'sandbox';
  const kind: Kind = hole ? 'hole' : houseDef ? 'house' : id.startsWith('daily-') ? 'daily' : id === 'sandbox' ? 'sandbox' : 'challenge';
  const level = hole ? holeLevel(hole) : houseDef ? houseLevel(houseDef) : levelFor(id);
  /** A house with one job and one goal (a hole, a Classic house): no score tags, the structure is the story. */
  const job = kind === 'house' || kind === 'hole';
  const houseRec = houseDef ? store.houseRec(houseDef.id) : null;
  if (houseDef) store.enterHouse(houseDef);
  /**
   * The first houses teach: the whole flight in the guide, Inspect's forecast of what falls, a
   * caddie that counts. Past them the guide shows only the first stretch, Inspect shows only the
   * load, and nobody says how much will fall. Other modes keep the full guide.
   */
  const teach = course ? course.teach : !houseDef || teaches(houseDef);

  const build = (): Session => {
    if (hole) {
      // A round picks the house up as it was left, with the strokes already on it.
      const world = new World(level.house, level.yard, 7);
      if (round?.damage) world.restore(round.damage);
      const s = new Session(level, 7, { world, fastResolve: true });
      s.shotsUsed = round?.strokes ?? 0;
      return s;
    }
    if (houseDef) {
      // Every attempt starts on a fresh house: it is a puzzle, not a renovation.
      const world = new World(level.house, level.yard, 7);
      if (houseRec) houseRec.shots = 0;
      return new Session(level, 7, { world, ammo: econ.inventory as Partial<Record<BallId, number>>, fastResolve: true });
    }
    return new Session(level, 7, { fastResolve: true });
  };
  let session = build();
  if (!job) store.started(level);
  /** Bricks hiding a special ball (same bricks every visit). */
  const hidden = houseDef ? hiddenBalls(houseDef, session.world.parts) : new Map<number, SpecialId>();

  const lowPower = (navigator.hardwareConcurrency ?? 8) <= 4;
  const canvas = h('canvas', { class: 'golf-canvas', 'aria-label': 'The house and the tee. Touch where to hit, pull back for power, let go to shoot.' });
  const renderer = new GolfRenderer(canvas, session.world, { lowPower, reducedMotion: app.reducedMotion, mood: hole ? hole.mood : moodFor(houseDef?.id ?? '') });

  // What the ball is aimed at (set by touch) and how hard (set by the pull).
  const aim = { target: { x: -1.5, y: 1.5, z: 0.02 }, pull: 0.7 };
  let aimed: AimedShot | null = null;
  let ball: BallId = 'standard';
  let inspecting = false;
  /** What the inspection view shows, rebuilt when the house or the aim spot changes. */
  let inspection: Inspection = { version: 0, patch: [], sure: [], chained: [], at: null };
  /** The impact the dark patch shows, and the one the teal and the note were worked out for ('' = none yet). */
  let inspectedKey = '';
  let settledKey = '';
  /** The forecast for the impact being shown, stepped a little each frame. */
  let inspectJob: Generator<void, InspectView, void> | null = null;
  /** The aim as last seen, and when it last moved: the reading settles once it has been still a moment. */
  let aimSig = '';
  let aimMovedAt = 0;
  let houseVersion = 0;
  let prediction: Prediction | null = null;
  let predDirty = true;
  /** Slow motion: how long is left of it (s of real time), and how slow (share of real time). */
  let slowmo = 0;
  let slowRate = SLOW_RATE;
  let paused = false;
  let modal = kind === 'challenge';
  let resultShown = false;
  let pins = pinsFor(session);
  /** The caddie's spot: lit only when the player asks, until the next shot (only where the caddie points). */
  let weak: number[] = [];
  /** How much the caddie gives away here: the house sets it (points, explains, or judges); elsewhere it points. */
  const caddieMode: CaddieMode = course?.caddie ?? houseDef?.caddie ?? 'point';
  /** The caddie's search of the house as it stands (see searchedFor), done in the background once it is still, so an answer is ready when asked. */
  let caddieFound: { rev: number; mods: ShotMods; spots: CaddieSpot[] } | null = null;
  let caddieSearch: { rev: number; mods: ShotMods; job: Generator<void, CaddieSpot[], void> } | null = null;
  /**
   * What Inspect and the caddie cost on this device: work done (ms), frames it was spread over, and
   * time from start to answer, plus recent frame times. Read by __golf.perf and, with ?perf in the
   * address, shown in a corner so it can be read on a phone, in Safari or from the Home Screen.
   */
  const perf = { inspectWork: 0, inspectFrames: 0, inspectWall: 0, caddieWork: 0, caddieFrames: 0, caddieWall: 0, askToAnswer: 0, aimWork: 0, frames: [] as number[] };
  let inspectRun = { start: 0, work: 0, frames: 0 };
  let searchRun = { start: 0, work: 0, frames: 0 };
  let askedAt = 0;
  /** The player asked and is waiting; when judging, with the shot being judged and the reading so far. */
  let caddieAsked: { shot: Proposal | null; judge: Generator<void, Judged, void> | null; view: Judged | null } | null = null;
  /**
   * Shots in a row on this attempt that brought no roof down. Once the player is stuck (ESCALATE_AFTER),
   * an explaining caddie sends them to its surest spot, and either kind nudges them to ask.
   */
  let stuck = 0;
  /** The shot the caddie's last verdict was about, while it is on screen: moving off it takes the verdict down. */
  let verdictFor: { shot: Proposal; text: string } | null = null;
  /** ?playtest: the session's record (playtest.ts), kept for houses; null in normal play. ?judge=plain: verdicts without the lean. */
  const ptLog = playtestLog();
  const pt = kind === 'house' ? ptLog : null;
  const plainJudge = playtestFlags(location.search).judge === 'plain';
  /** This attempt's number in the record, whether it is still open, the asks since the last shot, and what that shot was. */
  let ptAttempt = 0;
  let ptOpen = false;
  let ptAsks = 0;
  let ptFired: Record<string, unknown> = {};
  const ptStart = (): void => {
    if (!pt) return;
    ptAttempt = pt.attempt(id);
    ptOpen = true;
    ptAsks = 0;
    pt.add('start', { house: id, attempt: ptAttempt, caddie: caddieMode, judge: caddieMode === 'judge' ? pt.judge : undefined });
  };
  const ptEnd = (type: 'end' | 'leave', data: Record<string, unknown> = {}): void => {
    if (!pt || !ptOpen) return;
    ptOpen = false;
    pt.add(type, { house: id, attempt: ptAttempt, shots: session.shotsUsed, roof: session.world.roofSections().down, ...data });
  };
  /** What the caddie said to an ask, with what it was asked about. */
  const ptAnswer = (said: string, data: Record<string, unknown> = {}): void =>
    pt?.add('answer', { house: id, attempt: ptAttempt, shot: session.shotsUsed + 1, ask: ptAsks, said, wait: Math.round(performance.now() - askedAt), stuck, ...data });
  /** Keyboard aiming shows the guide without a thumb on the glass. */
  let keyAim = false;
  /** The player has picked a target at least once (until then no mark is shown). */
  let aimedOnce = false;
  /** The beat's clock for this pull (ms, performance.now() at the touch), and the next beat to tick. */
  let tempoT0 = 0;
  let nextBeat = 0;
  /** The keyboard swing has its own clock, from the moment Space or Enter goes down. */
  let keyT0 = 0;
  /** Time stopped by the automation hook (__golf.hold), for frame-exact screenshots. */
  let held = false;
  /** The camera is with a roof section going (CollapseView), and when that collapse last moved. */
  let collapseView: CollapseView | null = null;
  let collapseAt = 0;
  /** Roof sections that have hit the ground (or broken up) this attempt: the job bar counts these. */
  const landed = new Set<number>();
  /** The house is coming down at the end (the finale), and when it started. */
  let finale = false;
  let finaleAt = 0;
  let finaleDone: (() => void) | null = null;
  /** The putt running at the cup while the house comes down (golf). */
  let putt: Putt | null = null;
  /** The screen has gone: what was still to be said about the hole goes unsaid. */
  let left = false;
  /** What was left standing after each stroke played on this visit to the hole. */
  let lies: number[] = [];

  // ---------------------------------------------------------------- HUD

  const pauseBtn = h('button', { class: 'dd-icon', 'aria-label': 'Pause', html: ICON.pause, onClick: () => openPause() });
  const tool = (label: string, icon: string, onClick: () => void, extra: Record<string, string> = {}): HTMLButtonElement =>
    h('button', { class: 'dd-tool', 'aria-label': label, ...extra, onClick }, h('span', { class: 'icon', html: icon }), h('span', { class: 'dd-tool-label', text: label })) as HTMLButtonElement;
  const inspectBtn = tool('Inspect', GICON.inspect, () => toggleInspect(), { 'aria-pressed': 'false' });
  const caddieBtn = tool('Caddie', GICON.flag, () => askCaddie());
  // The wind, where there is any: which way and how hard, beside the flag on the range.
  const wind = level.wind && Math.hypot(level.wind.x, level.wind.z) > 0.05 ? level.wind : null;
  const windWords = (w: { x: number; z: number }): string => {
    const across = Math.abs(w.x) >= Math.abs(w.z) * 0.6 ? (w.x > 0 ? 'left to right' : 'right to left') : '';
    const along = Math.abs(w.z) >= 0.3 ? (w.z > 0 ? 'into you' : 'behind you') : '';
    return [across, along].filter(Boolean).join(', ');
  };
  const windChip = wind
    ? h(
        'div',
        { class: 'dd-wind', role: 'img', 'aria-label': `Wind ${Math.round(Math.hypot(wind.x, wind.z) * MPH_PER)} miles an hour, ${windWords(wind)}` },
        h('span', { class: 'dd-wind-arrow', html: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h14M12 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>', style: `transform: rotate(${Math.round((Math.atan2(wind.z, wind.x) * 180) / Math.PI)}deg)` }),
        h('b', { text: String(Math.round(Math.hypot(wind.x, wind.z) * MPH_PER)) }),
        h('span', { class: 'dd-wind-unit', text: 'mph' }),
      )
    : null;
  const tools = h('div', { class: 'dd-tools' }, inspectBtn, kind === 'challenge' ? null : caddieBtn, windChip);
  const titleEl = h('div', { class: 'dd-hud-title' });
  const objText = h('span', { class: 'dd-obj-text' });
  const objCount = h('b', { class: 'dd-obj-count' });
  const objFill = h('i', { class: 'dd-obj-fill' });
  const objBar = h('div', { class: 'dd-obj-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100' }, objFill);
  /** A house's roof, one segment per section: dark when down, outlined when the job needs it. */
  const roofBar = h('div', { class: 'dd-roof-bar', role: 'progressbar', 'aria-valuemin': '0' });
  /** A hole's progress: a ball on its way to the cup. */
  const line = puttLine();
  const hint = h('p', { class: 'dd-hint' });
  const card = h('div', { class: 'dd-card' }, titleEl, h('div', { class: 'dd-obj' }, objText, objCount), kind === 'hole' ? line.el : kind === 'house' ? roofBar : objBar, hint);
  const top = h('header', { class: 'dd-top' }, pauseBtn, card, tools);

  // The inspection key: what the colours mean, and what could fall from the spot being aimed at.
  const legendNote = h('p', { class: 'dd-legend-note' });
  const legend = h(
    'div',
    { class: 'dd-legend hidden', role: 'status' },
    h('div', { class: 'dd-legend-row' }, h('span', { text: 'Load' }), h('i', { class: 'dd-legend-ramp', 'aria-hidden': 'true' }), h('span', { text: 'At its limit' })),
    h(
      'div',
      { class: `dd-legend-keys${teach ? '' : ' hidden'}` },
      h('span', { class: 'dd-legend-item' }, h('i', { class: 'dd-legend-key hit', 'aria-hidden': 'true' }), 'Ball hits'),
      h('span', { class: 'dd-legend-item' }, h('i', { class: 'dd-legend-key rests', 'aria-hidden': 'true' }), 'Will fall'),
      h('span', { class: 'dd-legend-item' }, h('i', { class: 'dd-legend-key patch', 'aria-hidden': 'true' }), 'Knocked out'),
      h('span', { class: 'dd-legend-item' }, h('i', { class: 'dd-legend-key chain', 'aria-hidden': 'true' }), 'If gas goes'),
    ),
    legendNote,
  );

  // Hidden balls: a slot each, filled in as they are found. What they are stays a surprise.
  const finds = h('div', { class: `dd-finds${kind === 'house' ? '' : ' hidden'}`, role: 'status' });
  const scoreEl = h('div', { class: `dd-score${job || kind === 'sandbox' ? ' hidden' : ''}` });
  const tray = h('div', { class: 'dd-tray', role: 'radiogroup', 'aria-label': 'Ball' });
  const puRow = h('div', { class: 'dd-powerups' });
  const caption = h('p', { class: 'dd-caption', 'aria-live': 'polite' });
  // Screen readers and switch controls have no thumb to pull: this shoots at the current aim.
  const fireBtn = h('button', { class: 'dd-sr', text: 'Shoot', onClick: () => fire() });
  const bottom = h('div', { class: 'dd-bottom' }, caption, legend, finds, scoreEl, hole ? null : h('div', { class: 'dd-tray-row' }, tray, puRow), fireBtn);

  const headline = h('div', { class: 'dd-headline', 'aria-live': 'polite' });
  // The chain counter: climbs while a collapse spreads, one piece at a time.
  const chainNum = h('b');
  const chainEl = h('div', { class: 'dd-chain', 'aria-hidden': 'true' }, h('span', { text: 'Chain' }), chainNum);
  const banner = h('div', { class: 'dd-banner', role: 'status' });
  const coach = h('div', { class: 'dd-coach hidden', 'aria-hidden': 'true' }, h('span', { class: 'dd-coach-hand' }), h('b', {}, 'Touch a spot,', h('br'), 'pull back, let go', h('br'), 'on the beat'));

  // The pull: a band from where the thumb went down to where it is, a power ring, and the number.
  const SVGNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('class', 'dd-pull');
  svg.setAttribute('aria-hidden', 'true');
  const band = document.createElementNS(SVGNS, 'line');
  band.setAttribute('class', 'dd-band');
  const ringBack = document.createElementNS(SVGNS, 'circle');
  ringBack.setAttribute('class', 'dd-ring-back');
  ringBack.setAttribute('r', '30');
  const ring = document.createElementNS(SVGNS, 'circle');
  ring.setAttribute('class', 'dd-ring');
  ring.setAttribute('r', '30');
  const knob = document.createElementNS(SVGNS, 'circle');
  knob.setAttribute('class', 'dd-knob');
  knob.setAttribute('r', '9');
  const label = document.createElementNS(SVGNS, 'text');
  label.setAttribute('class', 'dd-pull-label');
  // The strike: a sweet-spot band around the power ring, and a pulse that closes in on it once a
  // beat (game/tempo.ts). Let go while the pulse is in the band: PURE.
  const bandW = Math.max(8, STRIKE.pure * PULSE_RUN * 2);
  const sweetUnder = document.createElementNS(SVGNS, 'circle');
  sweetUnder.setAttribute('class', 'dd-sweet-under');
  sweetUnder.setAttribute('r', String(BAND_R));
  sweetUnder.setAttribute('stroke-width', String(bandW + 4));
  const sweet = document.createElementNS(SVGNS, 'circle');
  sweet.setAttribute('class', 'dd-sweet');
  sweet.setAttribute('r', String(BAND_R));
  sweet.setAttribute('stroke-width', String(bandW));
  const pulseUnder = document.createElementNS(SVGNS, 'circle');
  pulseUnder.setAttribute('class', 'dd-pulse-under');
  const pulse = document.createElementNS(SVGNS, 'circle');
  pulse.setAttribute('class', 'dd-pulse');
  svg.append(band, sweetUnder, sweet, ringBack, ring, pulseUnder, pulse, knob, label);
  const RING_LEN = 2 * Math.PI * RING_R;
  /** How the last shot was struck, near where the thumb let go: PURE, or early or late and by how much. */
  const strikeCall = h('div', { class: 'dd-strike', 'aria-live': 'polite' });

  const el = h('main', { class: `screen golf-play dd dd-${kind}` }, canvas, svg, strikeCall, chainEl, headline, banner, coach, top, bottom);

  // ------------------------------------------------------------ the tray

  const count = (b: BallId): number => (b === 'standard' ? Infinity : (session.ammo[b] ?? 0));
  const trayBalls = (): BallId[] => {
    if (kind === 'house') return ['standard', ...SPECIALS.filter((b) => (econ.inventory[b] ?? 0) > 0)];
    return BALL_ORDER.filter((b) => b === 'standard' || b in level.balls);
  };

  const renderTray = (): void => {
    tray.replaceChildren();
    const list = trayBalls();
    if (!session.canUse(ball)) ball = 'standard';
    for (const b of list) {
      const n = count(b);
      const ok = session.canUse(b);
      tray.append(
        h(
          'button',
          {
            class: `dd-ball${b === ball ? ' on' : ''}${ok ? '' : ' empty'}`,
            role: 'radio',
            'aria-checked': String(b === ball),
            'aria-label': `${BALLS[b].name}${b === 'standard' ? ', unlimited' : Number.isFinite(n) ? `, ${n} left` : ''}`,
            disabled: !ok || session.phase !== 'aim',
            'data-ball': b,
            onClick: () => selectBall(b),
          },
          h('span', { class: 'dd-swatch', html: ballSwatch(b, 34) }),
          b !== 'standard' && Number.isFinite(n) ? h('span', { class: 'dd-count', text: String(n) }) : null,
        ),
      );
    }
    puRow.replaceChildren();
    for (const p of POWERUP_ORDER) {
      if (!(p in level.powerups)) continue;
      const n = session.powerups[p] ?? 0;
      const armed = session.armed.has(p);
      const active = p === 'precision' && session.precisionLeft > 0;
      puRow.append(
        h(
          'button',
          { class: `dd-pu${armed || active ? ' on' : ''}`, 'aria-pressed': String(armed), 'aria-label': `${POWERUPS[p].name}${Number.isFinite(n) ? `, ${n} left` : ''}`, disabled: (n <= 0 && !armed) || active || session.phase !== 'aim', onClick: () => togglePowerup(p) },
          h('span', { class: 'icon', html: GICON[p] }),
          Number.isFinite(n) ? h('span', { class: 'dd-count', text: String(n) }) : null,
        ),
      );
    }
    puRow.classList.toggle('hidden', !puRow.childElementCount);
  };

  let captionTimer = 0;
  /** Counts shots fired: a line the caddie meant for one shot is dropped once the next is away. */
  let shotSeq = 0;
  const say = (text: string, ms = 2600): void => {
    caption.textContent = text;
    caption.classList.add('show');
    window.clearTimeout(captionTimer);
    captionTimer = window.setTimeout(() => caption.classList.remove('show'), ms);
  };

  const selectBall = (b: BallId): void => {
    if (session.phase !== 'aim' || !session.canUse(b)) return;
    ball = b;
    app.play('select');
    say(b === 'standard' ? 'Standard ball. Unlimited.' : `${BALLS[b].name}: ${BALLS[b].hint}.`);
    predDirty = true;
    renderTray();
  };

  const togglePowerup = (p: PowerUpId): void => {
    if (!session.toggle(p)) return app.play('error');
    app.play(session.armed.has(p) ? 'arm' : 'tap');
    if (session.armed.has(p)) say(`${POWERUPS[p].name}: ${POWERUPS[p].blurb}`);
    predDirty = true;
    renderTray();
  };

  const toggleInspect = (on = !inspecting): void => {
    if (on === inspecting) return;
    inspecting = on;
    inspectBtn.classList.toggle('on', inspecting);
    inspectBtn.setAttribute('aria-pressed', String(inspecting));
    legend.classList.toggle('hidden', !inspecting);
    el.classList.toggle('inspecting', inspecting);
    inspectedKey = '';
    settledKey = '';
    inspectJob = null;
    app.play('tap');
  };

  /**
   * The spot being aimed at, as the inspection view sees it. The part the ball
   * meets first and the patch it knocks out follow the aim live; what the shared
   * forecast says comes down (solid teal) or could follow if the gas goes (light
   * teal), and the line under the key, wait until the aim has been still for a
   * moment, so a drag across a boundary does not strobe. The forecast is spread
   * over frames and remembered, so going back to a spot is instant.
   */
  const updateInspection = (now: number, until: number): void => {
    const w = session.world;
    if (!teach) {
      // Past the teaching houses Inspect is the load map alone: where the stress is, not what will
      // happen, and no mark where the ball lands (that is the read, wind and all).
      const key = `load|${houseVersion}`;
      if (key !== inspectedKey) {
        inspectedKey = key;
        inspection = { version: inspection.version + 1, patch: [], sure: [], chained: [], at: null };
        legendNote.textContent = 'The load on every part, as the house stands. Pale carries little; deep red is close to its limit. What falls is yours to read.';
        legendNote.classList.remove('settling');
      }
      return;
    }
    const sig = `${aim.target.x},${aim.target.y},${aim.target.z},${aim.pull},${ball}`;
    if (sig !== aimSig) {
      aimSig = sig;
      aimMovedAt = now;
    }
    // Read as struck pure: the ball goes where the guide goes, with the punch a pure strike adds.
    const impact = impactView(w, prediction, BALLS[ball], session.mods().damage * STRIKE.punch);
    const key = `${houseVersion}|${prediction ? 1 : 0}|${impact.struck}|${impact.patch.join()}`;
    if (key !== inspectedKey) {
      inspectedKey = key;
      inspectJob = null;
      inspection = { version: inspection.version + 1, patch: impact.patch, sure: [], chained: [], at: impact.at };
      legendNote.classList.add('settling');
    }
    if (settledKey === key || now - aimMovedAt < SETTLE_MS) return;
    if (!inspectJob) {
      inspectJob = inspectSteps(w, impact);
      inspectRun = { start: now, work: 0, frames: 0 };
    }
    const t0 = performance.now();
    inspectRun.frames++;
    for (;;) {
      const r = inspectJob.next();
      if (r.done) {
        inspectRun.work += performance.now() - t0;
        Object.assign(perf, { inspectWork: inspectRun.work, inspectFrames: inspectRun.frames, inspectWall: performance.now() - inspectRun.start });
        inspectJob = null;
        settledKey = key;
        inspection = { ...inspection, version: inspection.version + 1, sure: r.value.sure, chained: r.value.chained };
        legendNote.textContent = prediction ? inspectNote(w, r.value, aimed?.reach ?? true) : 'Line up a shot to see what it knocks out and what could fall with it.';
        legendNote.classList.remove('settling');
        return;
      }
      if (performance.now() >= until) {
        inspectRun.work += performance.now() - t0;
        return;
      }
    }
  };

  /** What the caddie's search depends on: the house as it stands and the power-ups armed for the shot (they change its reach and punch). */
  const searchedFor = (k: { rev: number; mods: ShotMods } | null, rev: number, m: ShotMods): boolean =>
    !!k && k.rev === rev && k.mods.damage === m.damage && k.mods.speed === m.speed && k.mods.bounceBonus === m.bounceBonus && k.mods.bounceHits === m.bounceHits && k.mods.golfers === m.golfers;
  const caddieReady = (): boolean => searchedFor(caddieFound, session.world.structureRevision(), session.mods());

  /** The shot lined up right now, as a judging caddie reads it, or null when none is (no aiming guide on screen). */
  const proposal = (): Proposal | null =>
    (keyAim || drag) && aimedOnce ? { x: aim.target.x, y: aim.target.y, z: aim.target.z, pull: aim.pull, ball, rev: session.world.structureRevision(), mods: session.mods() } : null;
  /** The shot is still the one lined up, on the same house. */
  const fresh = (p: Proposal): boolean => sameShot(p, proposal());
  const sameShot = (a: Proposal | null, b: Proposal | null): boolean =>
    !!a && !!b && a.x === b.x && a.y === b.y && a.z === b.z && a.pull === b.pull && a.ball === b.ball && searchedFor(a, b.rev, b.mods);

  /**
   * The judge's reading of a lined-up shot, read fresh from the aim (never from
   * the last frame's guide): at its pull, and pulled all the way too when the
   * pull is short of that, since a tapped spot keeps the last pull set.
   */
  function* judgeSteps(p: Proposal): Generator<void, Judged, void> {
    const w = session.world;
    const read = function* (pull: number): Generator<void, { view: InspectView; reach: boolean; landed: { x: number; y: number; z: number } | null }, void> {
      const aimed = shotAt(w, p.ball, p, pull, p.mods);
      yield;
      const pr = predict(w, aimed.shot, p.mods, 4);
      // Where it really crosses the face aimed at: in a wind, not where the thumb is.
      const c = aimed.reach ? crossing(w, aimed.shot, p.z, p.mods) : null;
      const landed = c ? { x: c.x, y: c.y, z: p.z } : null;
      return { view: yield* inspectSteps(w, impactView(w, pr, BALLS[p.ball], p.mods.damage * STRIKE.punch)), reach: aimed.reach, landed };
    };
    const at = yield* read(p.pull);
    const full = p.pull < FULL_PULL ? (yield* read(1)).view : null;
    return { at: at.view, reach: at.reach, pull: p.pull, full, landed: at.landed };
  }

  /**
   * Asking the caddie. Where it points (the first houses) it lights one spot
   * until the next shot; where it explains, it says where to look and what to
   * watch out for, and lights nothing; where it judges, it says what it makes
   * of the shot lined up. Asked for, never shown unasked.
   */
  const askCaddie = (): void => {
    if (blocked() || kind === 'challenge') return;
    app.play('tap');
    ptAsks++;
    pt?.add('ask', { house: id, attempt: ptAttempt, shot: session.shotsUsed + 1, ask: ptAsks, aim: aimedOnce ? at(aim.target) : null, face: aimedOnce ? aimFace(session.world, aim.target) : null, pull: aim.pull, ball });
    if (caddieMode === 'point' && weak.length) {
      say('Still that one. The yellow.', 2600);
      askedAt = performance.now();
      ptAnswer('Still that one. The yellow.', { lit: weak });
      return;
    }
    const shot = caddieMode === 'judge' ? proposal() : null;
    const judging = !!shot;
    caddieAsked = { shot, judge: shot ? judgeSteps(shot) : null, view: null };
    askedAt = performance.now();
    caddieBtn.classList.add('on');
    if (!caddieReady() || judging) say(caddieMode === 'judge' ? 'Let me see.' : 'Let me look at it.', 1800);
  };

  /** The caddie has what it needs: says it (and, where it points, lights the spot or a gas bottle). */
  const caddieSays = (spots: CaddieSpot[], judged: Judged | null): void => {
    const w = session.world;
    const best = spots[0];
    const escalate = stuck >= ESCALATE_AFTER;
    const shot = caddieAsked?.shot ?? null;
    caddieAsked = null;
    perf.askToAnswer = performance.now() - askedAt;
    caddieBtn.classList.remove('on');
    if (hole) {
      if (caddieMode === 'point' && best) weak = pointLit(w, best);
      say(holeLine(w, best, caddieMode === 'point'), 6500);
      caddieBtn.classList.toggle('on', weak.length > 0);
      return;
    }
    if (caddieMode === 'judge') {
      // Not a shot it would keep: which way the best spot lies from where the ball would cross the
      // face aimed at (a direction, never a place). Not from the thumb: in a wind they are not the same.
      const toward = judged && shot && best ? lean(w, judged.landed ?? shot, best) : null;
      const text = judgeLine(judged, best, plainJudge ? null : toward);
      say(text, 6500);
      ptAnswer(text, {
        aim: shot ? at(shot) : null,
        pull: shot?.pull,
        reach: judged?.reach,
        read: judged ? { roof: judged.at.roof, sure: judged.at.roof - judged.at.roofMasonry } : null,
        best: best ? { part: best.part, roof: best.roof, sure: best.roofSure, wall: caddieArea(w, best).wall } : null,
        // The lean the verdict was worked out with, and whether the words carried it (not under ?judge=plain, nor on a shot it keeps).
        lean: toward,
        leanSaid: text !== judgeLine(judged, best, null),
        // Whether the words would carry it with the lean on: under ?judge=plain, what the plain condition is scored against.
        leanWould: judgeLine(judged, best, toward) !== judgeLine(judged, best, null),
      });
      verdictFor = judged && shot ? { shot, text } : null;
      return;
    }
    if (caddieMode === 'explain') {
      const spot = escalate ? surest(spots) : best;
      const text = spot ? explainLine(w, spot, teach) : EXPLAIN_NOTHING;
      say(text, 6500);
      ptAnswer(text, { spot: spot ? { part: spot.part, roof: spot.roof, sure: spot.roofSure, wall: caddieArea(w, spot).wall } : null, escalated: escalate });
      return;
    }
    if (best) {
      weak = pointLit(w, best);
      say(pointLine(best), 4200);
      ptAnswer(pointLine(best), { lit: weak, spot: { part: best.part, roof: best.roof, sure: best.roofSure } });
    } else {
      const bottle = w.parts.find((p) => p.volatile && p.state === PartState.Intact);
      if (bottle) {
        weak = [bottle.id];
        say('Nothing up there is close to giving. Set off a gas bottle and see what it shakes loose.', 4200);
        ptAnswer('Nothing up there is close to giving. Set off a gas bottle and see what it shakes loose.', { lit: weak });
      } else {
        say('I have got nothing. Make a hole and I will look again.', 3200);
        ptAnswer('I have got nothing. Make a hole and I will look again.');
      }
    }
    caddieBtn.classList.toggle('on', weak.length > 0);
  };

  /**
   * The caddie's share of the frame, after Inspect's: the reading of a shot it
   * was asked to judge, then the search of the house if the house has changed
   * since it last looked. A judgement on no shot needs neither.
   */
  const stepCaddie = (until: number): void => {
    const w = session.world;
    // The player moved before the answer came: judge the shot lined up now, not the one asked about.
    if (caddieAsked?.shot) {
      const now = proposal();
      if (!sameShot(caddieAsked.shot, now)) {
        caddieAsked.shot = now;
        caddieAsked.judge = now ? judgeSteps(now) : null;
        caddieAsked.view = null;
      }
    }
    if (caddieAsked?.judge) {
      for (;;) {
        const r = caddieAsked.judge.next();
        if (r.done) {
          caddieAsked.view = r.value;
          caddieAsked.judge = null;
          break;
        }
        if (performance.now() >= until) return;
      }
    }
    if (caddieAsked && caddieMode === 'judge' && !caddieAsked.view) return caddieSays(caddieFound?.spots ?? [], null);
    const rev = w.structureRevision();
    const mods = session.mods();
    if (!searchedFor(caddieFound, rev, mods)) {
      if (!caddieSearch || !searchedFor(caddieSearch, rev, mods)) {
        // Every spot the search judged (it judges them all, keeping more costs nothing): the escalation picks among them.
        caddieSearch = { rev, mods, job: reachableWeakPointsSteps(w, 12, mods) };
        searchRun = { start: performance.now(), work: 0, frames: 0 };
      }
      const t0 = performance.now();
      if (t0 < until) searchRun.frames++;
      for (;;) {
        if (performance.now() >= until) {
          searchRun.work += Math.max(0, performance.now() - t0);
          return;
        }
        const r = caddieSearch.job.next();
        if (r.done) {
          searchRun.work += performance.now() - t0;
          Object.assign(perf, { caddieWork: searchRun.work, caddieFrames: searchRun.frames, caddieWall: performance.now() - searchRun.start });
          caddieFound = { rev, mods, spots: r.value };
          caddieSearch = null;
          break;
        }
      }
    }
    if (caddieAsked && caddieFound) caddieSays(caddieFound.spots, caddieAsked.view);
  };

  // ------------------------------------------------------------ the card

  const renderCard = (): void => {
    const share = session.world.destruction() * 100;
    const d = share > 0 && share < 10 ? share.toFixed(1) : String(Math.floor(share));
    if (hole) {
      const up = session.world.standing();
      const n = Math.min(session.shotsUsed + (session.phase === 'aim' && !session.completed ? 1 : 0), level.shots);
      const last = !session.completed && session.shotsUsed >= level.shots - 1;
      titleEl.replaceChildren(h('span', { class: 'dd-no', text: String(holeNo) }), h('b', { text: hole.name }), h('span', { class: 'dd-down', text: `Par ${hole.par}` }));
      const thru = round?.card.length && !last && !session.completed && !session.failed ? h('span', { class: 'gh-thru', 'aria-label': `${sayPar(roundToPar(round))} for the round` }, fmtPar(roundToPar(round))) : null;
      objText.replaceChildren(h('b', { class: `gh-stroke${last ? ' last' : ''}`, text: last ? 'Last stroke' : `Stroke ${Math.max(1, n)}` }), ...(thru ? [thru] : []));
      objCount.replaceChildren(...(session.completed ? ['Down'] : [`${Math.ceil(up * 100)}%`, h('span', { class: 'gh-standing', text: ' standing' })]));
      line.roll(up);
      card.classList.toggle('done', session.completed);
      return;
    }
    if (kind === 'house' && houseDef) {
      const left = session.shotsLeft;
      titleEl.replaceChildren(h('span', { class: 'dd-no', text: houseDef.number }), h('b', { text: houseDef.name }), h('span', { class: `dd-down${left <= 1 ? ' last' : ''}` }, `${left} `, h('span', { class: 'dd-down-word', text: `shot${left === 1 ? '' : 's'} ` }), 'left'));
      const done = session.completed;
      // The bar counts sections on the ground: each one ticks in as it lands, not as it lets go.
      const { total } = session.world.roofSections();
      const down = landed.size;
      if (done) objText.textContent = `Done in ${session.shotsUsed}.`;
      else objText.replaceChildren(`${roofJob(houseDef)} · `, h('span', { class: 'dd-nowrap', text: `par ${houseDef.par}` }));
      objCount.textContent = `${down}/${total}`;
      if (roofBar.childElementCount !== total) roofBar.replaceChildren(...Array.from({ length: total }, (_, i) => h('i', { class: i < houseDef.roof ? 'need' : '' })));
      roofBar.querySelectorAll('i').forEach((seg, i) => seg.classList.toggle('down', i < down));
      roofBar.setAttribute('aria-valuemax', String(total));
      roofBar.setAttribute('aria-valuenow', String(down));
      roofBar.setAttribute('aria-label', `${down} of ${total} roof sections down. The job needs ${houseDef.roof}.`);
      card.classList.toggle('done', done);
    } else if (kind === 'daily' || kind === 'sandbox' || level.mode === 'score') {
      titleEl.replaceChildren(h('span', { class: 'dd-no', text: level.number }), h('b', { text: level.title }), h('span', { class: 'dd-down', text: `${d}% down` }));
      objText.textContent = kind === 'sandbox' ? 'No objective. Every ball, as many as you like.' : `${Number.isFinite(session.shotsLeft) ? session.shotsLeft : ''} shot${session.shotsLeft === 1 ? '' : 's'} left`;
      objCount.textContent = '';
      objFill.style.transform = `scaleX(${kind === 'sandbox' ? Math.min(1, share / 100) : Number.isFinite(level.shots) ? session.shotsUsed / level.shots : 0})`;
    } else {
      titleEl.replaceChildren(h('span', { class: 'dd-no', text: level.number }), h('b', { text: level.title }), h('span', { class: 'dd-down', text: `${session.shotsLeft} left` }));
      const o = level.objectives[0] as Objective | undefined;
      if (o) {
        const [a, b] = session.progress(o);
        objText.textContent = objectiveText(o);
        objCount.textContent = progressText(o, a, b);
        objFill.style.transform = `scaleX(${Math.min(1, b > 0 ? a / b : 0)})`;
      }
    }
    scoreEl.replaceChildren(h('b', { text: fmt(session.score) }), h('span', { text: session.streak >= 2 ? `streak x${(1 + 0.25 * (session.streak - 1)).toFixed(2).replace(/0$/, '')}` : 'points' }));
  };

  const progressText = (o: Objective, a: number, b: number): string => {
    if (o.kind === 'target' || o.kind === 'enter' || o.kind === 'through' || (o.kind === 'collapse' && o.what !== 'roof' && o.what !== 'floor')) return a >= b ? 'Done' : '';
    if (o.kind === 'destruction' || o.kind === 'wall') return `${Math.min(a, b)}%`;
    return `${Math.min(a, b)}/${b}`;
  };

  // ----------------------------------------------------------- hidden balls

  const renderFinds = (): void => {
    if (!houseRec) return;
    const found = houseRec.found.filter((id) => hidden.has(id));
    finds.replaceChildren(h('span', { class: 'dd-finds-label', text: 'Hidden balls' }));
    for (const [id, b] of hidden) {
      const got = found.includes(id);
      finds.append(h('span', { class: `dd-slot${got ? ' got' : ''}`, html: got ? ballSwatch(b, 22) : '', 'aria-hidden': 'true' }));
    }
    finds.setAttribute('aria-label', `${found.length} of ${hidden.size} hidden balls found`);
  };

  /** A brick with a ball inside broke or fell: out it pops. */
  const reveal = (partId: number): void => {
    const b = hidden.get(partId);
    if (!b || !houseRec || houseRec.found.includes(partId)) return;
    houseRec.found.push(partId);
    const kept = stash(econ, b);
    store.save();
    const p = session.world.parts[partId] as Part;
    const d = session.world.debrisOf(partId);
    renderer.revealBall(d ? d.x : p.x, d ? d.y : p.y, (d ? d.z : p.z) + 0.2, b);
    app.play('earned');
    app.buzz([10, 40, 10, 40, 20]);
    showBanner(`Found a ${BALLS[b].name} ball`, kept ? `${BALLS[b].hint[0]?.toUpperCase()}${BALLS[b].hint.slice(1)}. It is in your bag.` : 'Your bag is full of these, so it rolls away.', b);
    renderFinds();
    renderTray();
    const chip = tray.querySelector(`[data-ball="${b}"]`);
    chip?.classList.add('fresh');
    window.setTimeout(() => chip?.classList.remove('fresh'), 1400);
  };

  // -------------------------------------------------------------- pulling

  let drag: { id: number; y0: number; x0: number; armed: boolean } | null = null;
  const blocked = (): boolean =>
    modal || paused || resultShown || finale || session.phase !== 'aim' || session.shotsLeft <= 0 || (job && (session.completed || session.failed)) || !!collapseView || !renderer.atTee();

  /** What is under a screen point (see pickTarget: an opening means the opening). */
  const pick = (sx: number, sy: number): { x: number; y: number; z: number } | null => pickTarget(session.world, renderer.ray(sx, sy));

  /** Where the pull ring sits: where the thumb went down, or (keyboard) on the aim mark. */
  const ringAt = (): { x: number; y: number } | null => (drag ? { x: drag.x0, y: drag.y0 } : keyMode && keyAim && aimedOnce ? renderer.project(aim.target.x, aim.target.y, aim.target.z) : null);
  /** The beat clock for whatever is aiming now. */
  const tempoNow = (now: number): number => now - (drag ? tempoT0 : keyT0);
  /** Space or Enter is held: the keyboard's swing, timed like a held pull. */
  let keySwing = false;
  /** The last aim came from the keyboard: the pull ring then sits on the aim mark (a thumb carries its own). */
  let keyMode = false;

  const drawPull = (x: number, y: number): void => {
    const at = ringAt();
    if (!at) return;
    svg.classList.add('on');
    band.setAttribute('x1', String(at.x));
    band.setAttribute('y1', String(at.y));
    band.setAttribute('x2', String(x));
    band.setAttribute('y2', String(y));
    for (const c of [ringBack, ring, sweetUnder, sweet, pulse, pulseUnder]) {
      c.setAttribute('cx', String(at.x));
      c.setAttribute('cy', String(at.y));
    }
    knob.setAttribute('cx', String(x));
    knob.setAttribute('cy', String(y));
    ring.setAttribute('stroke-dasharray', `${RING_LEN * aim.pull} ${RING_LEN}`);
    const armed = drag ? drag.armed : true;
    svg.classList.toggle('max', aim.pull >= 0.999);
    svg.classList.toggle('cancel', !armed);
    svg.classList.toggle('short', armed && !!aimed && !aimed.reach);
    svg.classList.toggle('keys', !drag);
    label.setAttribute('x', String(at.x));
    label.setAttribute('y', String(at.y - BAND_R - 16));
    label.textContent = !armed ? 'Pull back' : aimed && !aimed.reach ? 'Too soft' : `${Math.round(aim.pull * 100)}%`;
  };

  /**
   * The pulse, every frame while a pull is on: it waits at the edge, closes in on the band once a
   * beat and passes inside the ring after it. The band lights while a release would be pure. With
   * reduced motion the pulse does not move: the band itself brightens toward the beat. A soft tick
   * on each beat, so the tempo can be heard as well as seen.
   */
  let pulseShown = false;
  /** No swing on: the ring (keyboard aiming) shows the pull alone. */
  const hidePulse = (): void => {
    pulseShown = false;
    for (const c of [pulse, pulseUnder]) c.setAttribute('r', '0');
    sweet.classList.remove('lit');
    sweet.style.opacity = '';
  };
  const drawTempo = (now: number): void => {
    if (!ringAt()) return;
    pulseShown = true;
    const t = tempoNow(now);
    const { approach, inBand } = pulseAt(t);
    sweet.classList.toggle('lit', inBand);
    if (calm()) {
      pulse.setAttribute('r', '0');
      pulseUnder.setAttribute('r', '0');
      sweet.style.opacity = String(0.25 + 0.75 * Math.max(0, 1 - Math.abs(approach) / 0.35));
    } else {
      sweet.style.opacity = '';
      const r = Math.max(4, BAND_R + approach * PULSE_RUN);
      const fade = approach >= 0 ? 1 : Math.max(0, 1 + approach * 3);
      const waiting = t < TEMPO.firstBeatMs - TEMPO.periodMs / 2;
      for (const c of [pulse, pulseUnder]) {
        c.setAttribute('r', String(r));
        c.style.opacity = String(fade * (waiting ? 0.45 : 1));
      }
    }
    if (t >= nextBeat) {
      if (!drag || drag.armed) app.play('beat', 0.6);
      while (nextBeat <= t) nextBeat += TEMPO.periodMs;
    }
  };

  const endPull = (): void => {
    drag = null;
    svg.classList.remove('on', 'max', 'cancel', 'short', 'keys');
    sweet.classList.remove('lit');
    el.classList.remove('pulling');
  };

  // Touch: the spot under the thumb becomes the target, and the beat starts. Pull back: power.
  // Let go: the shot, struck as well as the release was timed. Letting go without a pull keeps the
  // new target, so aiming and shooting can be separate.
  canvas.addEventListener('pointerdown', (ev) => {
    if (drag || blocked()) return;
    canvas.setPointerCapture(ev.pointerId);
    const t = pick(ev.clientX, ev.clientY);
    if (t) aim.target = t;
    aimedOnce = true;
    keyAim = true;
    // The house's intro gives way once the player starts aiming: on the big houses it covers the ridge.
    hint.classList.add('gone');
    drag = { id: ev.pointerId, x0: ev.clientX, y0: ev.clientY, armed: false };
    keyMode = false;
    tempoT0 = performance.now();
    nextBeat = TEMPO.firstBeatMs;
    el.classList.add('pulling');
    predDirty = true;
    drawPull(ev.clientX, ev.clientY);
    drawTempo(tempoT0);
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!drag || drag.id !== ev.pointerId) return;
    const back = Math.max(0, ev.clientY - drag.y0);
    const was = aim.pull;
    const armed = !isCancel(back);
    if (armed) aim.pull = pullFrom(back, renderer.height || window.innerHeight);
    if (armed && !drag.armed) app.buzz(6);
    if (aim.pull >= 0.999 && was < 0.999) app.buzz(10);
    drag.armed = armed;
    predDirty = true;
    drawPull(ev.clientX, ev.clientY);
  });
  canvas.addEventListener('pointerup', (ev) => {
    if (!drag || drag.id !== ev.pointerId) return;
    const go = drag.armed;
    const strike = strikeAt(performance.now() - tempoT0);
    endPull();
    if (go) fire(strike);
    else predDirty = true;
  });
  canvas.addEventListener('pointercancel', (ev) => {
    if (drag && drag.id === ev.pointerId) endPull();
  });

  const onKey = (ev: KeyboardEvent): void => {
    if (modal || resultShown || paused) return;
    const step = ev.shiftKey ? 0.05 : 0.3;
    let handled = true;
    switch (ev.key) {
      case 'ArrowLeft':
        aim.target.x -= step;
        break;
      case 'ArrowRight':
        aim.target.x += step;
        break;
      case 'ArrowUp':
        aim.target.y = Math.min(16, aim.target.y + step);
        break;
      case 'ArrowDown':
        aim.target.y = Math.max(0.12, aim.target.y - step);
        break;
      case 'w':
        aim.pull = Math.min(1, aim.pull + (ev.shiftKey ? 0.01 : 0.05));
        break;
      case 's':
        aim.pull = Math.max(0, aim.pull - (ev.shiftKey ? 0.01 : 0.05));
        break;
      case ' ':
      case 'Enter':
        // Held like a pull: the beat starts on the press and the shot goes on the release (onKeyUp).
        if (!ev.repeat && !keySwing && session.phase === 'aim' && !blocked()) {
          keySwing = true;
          keyT0 = performance.now();
          nextBeat = TEMPO.firstBeatMs;
          app.buzz(6);
        }
        break;
      case 'x':
        toggleInspect();
        break;
      case 'c':
        askCaddie();
        break;
      case 'Escape':
        openPause();
        break;
      default: {
        const n = Number(ev.key);
        const avail = trayBalls();
        if (n >= 1 && n <= avail.length) selectBall(avail[n - 1] as BallId);
        else handled = false;
      }
    }
    if (handled) {
      keyAim = true;
      keyMode = true;
      aimedOnce = true;
      hint.classList.add('gone');
      predDirty = true;
      ev.preventDefault();
    }
  };
  const onKeyUp = (ev: KeyboardEvent): void => {
    if ((ev.key !== ' ' && ev.key !== 'Enter') || !keySwing) return;
    keySwing = false;
    ev.preventDefault();
    if (modal || resultShown || paused) return;
    fire(strikeAt(performance.now() - keyT0));
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKeyUp);

  // Stop the page from scrolling, zooming or swiping back under the game; sheets still scroll.
  const stopTouch = (ev: TouchEvent): void => {
    if (ev.target instanceof Element && ev.target.closest('.sheet')) return;
    ev.preventDefault();
  };
  el.addEventListener('touchmove', stopTouch, { passive: false });
  const stopGesture = (ev: Event): void => ev.preventDefault();
  document.addEventListener('gesturestart', stopGesture);

  // --------------------------------------------------------------- fire

  /**
   * Takes the shot lined up, struck as timed: `strike` is the release against the beat (game/tempo.ts),
   * or undefined for a plain, straight hit (the Shoot button for screen readers and switch controls,
   * which cannot see the pulse; a plain hit is never pure).
   */
  const fire = (strike?: number): void => {
    if (blocked()) return;
    const shot = shotAt(session.world, ball, aim.target, aim.pull, session.mods(), strike).shot;
    session.focus = new Set([...pins, ...weak]);
    if (!session.fire(shot)) {
      app.play('error');
      return;
    }
    ptFired = { aim: at(aim.target), face: aimFace(session.world, aim.target), pull: aim.pull, ball, asks: ptAsks, strike };
    ptAsks = 0;
    const effect = strikeEffect(strike);
    if (effect.kind === 'pure') app.play('pure', shot.power);
    else if (effect.kind === 'plain') app.play(ball === 'standard' ? 'thwack' : 'special', shot.power);
    else app.play('mishit', shot.power);
    if (ball !== 'standard' && effect.kind !== 'plain') app.play('special', shot.power * 0.6);
    app.buzz(effect.kind === 'pure' ? [6, 20, 14] : 8);
    callStrike(strike);
    shotSeq++;
    window.clearTimeout(captionTimer);
    caption.classList.remove('show');
    hypeAt = 0;
    booms = 0;
    timbers = 0;
    if (hole && round) {
      round.strokes = Math.min(session.shotsUsed, level.shots - 1);
      store.save();
    }
    if (job) {
      const last = session.shotsLeft === 0;
      if (last) { shout(hole ? 'LAST STROKE' : 'LAST BALL', 'cool'); app.play('heartbeat', 1); }
      else if (shot.power >= 0.97) rattle();
    }
    keyAim = false;
    weak = [];
    caddieAsked = null;
    caddieBtn.classList.remove('on');
    shownTag = null;
    headline.classList.remove('show');
    coach.classList.add('hidden');
    hint.classList.add('gone');
    if (houseRec) {
      houseRec.shots++;
      store.save();
    }
    if (!store.data.coached) {
      store.data.coached = true;
      store.save();
    }
    renderAll();
  };

  /**
   * The strike, called on the lawn above the tray: PURE in gold, or EARLY or LATE
   * with which way it curves, and a strip with the band in the middle and a tick where the
   * release was, so a miss shows how much it missed by.
   */
  let strikeTimer = 0;
  const callStrike = (strike: number | undefined): void => {
    if (strike === undefined) return;
    const e = strikeEffect(strike);
    const word = e.kind === 'pure' ? 'PURE' : e.kind === 'early' ? 'EARLY' : 'LATE';
    const sub = e.kind === 'pure' ? 'On the beat' : e.kind === 'early' ? (e.miss > 0.45 ? 'Hooked hard left' : 'Hooks left') : e.miss > 0.45 ? 'Sliced hard right' : 'Slices right';
    const tick = h('i', { class: 'dd-strike-tick' });
    tick.style.left = `${50 + Math.max(-1, Math.min(1, strike)) * 50}%`;
    const strip = h('span', { class: 'dd-strike-strip', 'aria-hidden': 'true' }, h('i', { class: 'dd-strike-band' }), tick);
    (strip.firstChild as HTMLElement).style.width = `${STRIKE.pure * 100}%`;
    strikeCall.replaceChildren(h('b', { text: word }), h('span', { class: 'dd-strike-sub', text: sub }), strip);
    strikeCall.className = `dd-strike ${e.kind}`;
    // On the lawn just above the tray, never over the house: the ball is on its way there.
    const host = el.getBoundingClientRect();
    const tray = bottom.getBoundingClientRect();
    const wide = host.width || window.innerWidth;
    const x = tray.width ? tray.left - host.left + tray.width / 2 : wide / 2;
    const y = tray.height ? tray.top - host.top - 12 : (host.height || window.innerHeight) - 140;
    strikeCall.style.left = `${Math.max(90, Math.min(wide - 90, x))}px`;
    strikeCall.style.top = `${y}px`;
    void strikeCall.offsetWidth;
    strikeCall.classList.add('show');
    window.clearTimeout(strikeTimer);
    // Long enough to still be there when the ball lands, so the strike and what it did read together.
    strikeTimer = window.setTimeout(() => strikeCall.classList.remove('show'), e.kind === 'pure' ? 1800 : 2300);
  };

  // ------------------------------------------------------------ headlines

  let shownTag: ShotTag | null = null;
  let headlineTimer = 0;
  // ------------------------------------------------------- over the top
  // Big reactions: flashes, a rattling HUD, confetti, and a shout across the screen for the few
  // moments the job is about (the roof giving, a gas bottle, the last ball). Everything else is
  // felt, not read: the chain counter shows size, sound, shake and slow motion do the rest.
  // All of it is layered on what the simulation actually did; none of it changes a result.
  const calm = (): boolean => app.reducedMotion;
  const { shout, flash, rattle, confetti } = createJuice(el, calm);
  /** Chain sizes that step the response up (sound, shake, slow motion), smallest first. */
  const HYPE = [25, 60, 120, 200, 320, 480];
  let hypeAt = 0;
  let booms = 0;
  let timbers = 0;
  let roofShouted = 0;
  const hype = (chain: number): void => {
    while (hypeAt < HYPE.length && chain >= (HYPE[hypeAt] as number)) {
      hypeAt++;
      app.play(hypeAt >= 4 ? 'earned' : 'bonus');
      rattle(hypeAt >= 3);
      if (!calm()) {
        slowmo = Math.max(slowmo, 0.25 + hypeAt * 0.12);
        renderer.fx.shake = Math.min(1, renderer.fx.shake + 0.2 + hypeAt * 0.08);
      }
      app.buzz([20, 30, 20 + hypeAt * 10]);
    }
  };
  /**
   * The roof gives: called as each collapse with roof in it lets go. The camera eases in toward it
   * (further back the bigger it is) and time slows in step with its size; both go home once it
   * settles. The shouts mark the share of the roof that is down. None of the motion with reduced
   * motion: the camera stays at the tee and time runs as it is.
   */
  const roofMoment = (e: Extract<SimEvent, { t: 'collapse' }>): void => {
    const size = e.count + e.roof * 30;
    if (!calm()) {
      if (!finale && kind === 'house') {
        collapseView = { x: e.x, y: e.y, z: e.z, size: Math.max(size, collapseView?.size ?? 0) };
        collapseAt = performance.now();
      }
      // Longer and deeper the bigger it is: a small section is a breath, half the roof a long one.
      slowmo = Math.max(slowmo, Math.min(1.7, 0.35 + size / 160));
      slowRate = Math.min(slowRate, Math.max(0.22, 0.5 - size / 500));
      renderer.fx.shake = Math.min(1, renderer.fx.shake + 0.3 + Math.min(0.3, size / 300));
    }
    const share = session.world.roofDown();
    const step = share >= 0.9 ? 3 : share >= 0.45 ? 2 : share >= 0.15 ? 1 : 0;
    if (step <= roofShouted) return;
    roofShouted = step;
    // The finale is its own moment: the rumble says it, the stamp names it.
    if (kind !== 'house' || finale) return;
    shout(step === 3 ? 'ROOF IS DOWN' : step === 2 ? 'THERE SHE GOES' : 'TIMBER', step === 3 ? 'gold' : 'hot', '', 'roof');
    flash(step === 3 ? 'rgba(255,214,102,0.55)' : 'rgba(255,255,255,0.35)');
    rattle(true);
    app.buzz([40, 30, 60]);
  };

  /**
   * A roof section on the ground (or broken up on the way): its own heavy thud, a burst of dust
   * where it lands, and a tick on the job bar that climbs in pitch as the bar fills.
   */
  const sectionDown = (part: number, x: number, y: number, z: number, heard = true): void => {
    if (landed.has(part)) return;
    landed.add(part);
    const { total } = session.world.roofSections();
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
  /** Sections that came down without a landing the sim reported (settled where they fell): counted, quietly. */
  const syncSections = (): void => {
    const P = session.world.parts;
    for (const p of P) if (isRoofSection(p) && p.state !== PartState.Intact && !landed.has(p.id)) sectionDown(p.id, p.x, p.y, p.z, false);
  };

  const showHeadline = (tag: ShotTag, sub = ''): void => {
    const rank = (t: ShotTag | null): number => (t ? TAG_ORDER.length - TAG_ORDER.indexOf(t) : 0);
    if (rank(tag) < rank(shownTag) || (tag === shownTag && !sub)) return;
    shownTag = tag;
    headline.replaceChildren(h('b', { text: TAG_LABEL[tag] }), ...(sub ? [h('span', { text: sub })] : []));
    headline.className = `dd-headline show t-${tag}`;
    void headline.offsetWidth;
    headline.classList.add('pop');
    window.clearTimeout(headlineTimer);
    headlineTimer = window.setTimeout(() => headline.classList.remove('show', 'pop'), 2200);
  };

  /** The response scales with the shot: small hits tick, criticals slow time, collapses shake the lot. */
  const reactTo = (tier: Tier, tag: ShotTag | null): void => {
    if (tag === 'support') {
      app.play('snap', 1);
      app.buzz(25);
    }
    if (tier >= 3 && !app.reducedMotion) slowmo = Math.max(slowmo, tier === 4 ? 0.95 : 0.5);
    if (tier >= 3) renderer.fx.shake = Math.min(1, renderer.fx.shake + (tier === 4 ? 0.7 : 0.4));
    if (tier === 4) app.buzz([30, 50, 30]);
  };

  let bannerTimer = 0;
  /** A find while the camera is in on a collapse waits for it to come home; in the finale the card says it all. */
  let bannerLater: [string, string, BallId | undefined] | null = null;
  const showBanner = (title: string, line: string, swatch?: BallId): void => {
    if (finale) return;
    if (collapseView) {
      bannerLater = [title, line, swatch];
      return;
    }
    // The strike has been seen by now; the find takes the same spot.
    strikeCall.classList.remove('show');
    banner.replaceChildren(...(swatch ? [h('span', { class: 'dd-swatch', html: ballSwatch(swatch, 40) })] : []), h('div', {}, h('b', { text: title }), h('span', { text: line })));
    banner.classList.remove('show');
    void banner.offsetWidth;
    banner.classList.add('show');
    window.clearTimeout(bannerTimer);
    bannerTimer = window.setTimeout(() => banner.classList.remove('show'), 4500);
  };

  // ------------------------------------------------------- sound and feel

  const variant = (p: Part): 'wood' | 'steel' | 'concrete' | 'brick' => {
    const m = MATERIALS[p.mat].sound;
    return m === 'wood' ? 'wood' : m === 'steel' ? 'steel' : m === 'concrete' ? 'concrete' : 'brick';
  };

  const sounds = (events: SimEvent[]): void => {
    const P = session.world.parts;
    let budget = SOUND_BUDGET;
    const play = (...args: Parameters<App['play']>): void => {
      if (budget-- > 0) app.play(...args);
    };
    let glass = 0;
    for (const e of events) {
      switch (e.t) {
        case 'hit': {
          const p = P[e.part] as Part;
          if (p.kind === 'glass' || e.broke) break;
          const s = Math.min(1, e.speed / 22);
          const def = session.world.balls.find((b) => b.id === e.ball)?.def;
          if (def?.id === 'super') play('ping', s);
          else play(MATERIALS[p.mat].sound === 'soft' || MATERIALS[p.mat].sound === 'leaf' ? 'thump' : 'crack', s * 0.6, variant(p));
          break;
        }
        case 'break': {
          const p = P[e.part] as Part;
          if (kind === 'house' && isRoofSection(p)) sectionDown(p.id, e.x, e.y, e.z);
          const m = MATERIALS[p.mat];
          if (m.sound === 'glass' || m.sound === 'ceramic') {
            // One shatter per frame is enough; more panes only make it louder.
            if (glass++ === 0) play('glass', p.kind === 'glass' ? 0.9 : 0.55);
          } else if (p.kind === 'column' || p.kind === 'beam' || p.kind === 'lintel') play('snap', 0.8);
          else play('crack', 0.7, variant(p));
          break;
        }
        case 'seam':
          play('seam');
          app.buzz([8, 30, 8]);
          renderer.fx.shake = Math.max(renderer.fx.shake, 0.15);
          break;
        case 'ground':
          if (e.speed > 4) play('thump', Math.min(1, e.speed / 15));
          break;
        case 'leaves':
          play('rustle', 0.6);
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
          if (e.roof) roofMoment(e);
          else if (e.count > 30) rattle();
          break;
        case 'land':
          if (kind === 'house' && isRoofSection(P[e.part] as Part)) sectionDown(e.part, e.x, e.y, e.z);
          else if (e.speed > 5) play('impact', Math.min(0.8, e.speed / 14));
          break;
        case 'blast':
          play('detonate', e.ball ? 0.8 : 1, e.ball ? 'small' : 'heavy');
          app.buzz(30);
          booms++;
          // One word for the first bottle; the ones it sets off are heard and felt, not spelled out.
          if (booms === 1) shout('BOOM', 'boom');
          flash('rgba(255,140,40,0.5)');
          rattle(booms > 1);
          if (!calm()) {
            slowmo = Math.max(slowmo, 0.3 + Math.min(4, booms) * 0.15);
            renderer.fx.shake = Math.min(1, renderer.fx.shake + 0.35);
          }
          break;
        case 'fault':
          play('crackRun', 1);
          app.buzz([10, 20, 10, 20, 30]);
          rattle();
          if (!calm()) slowmo = Math.max(slowmo, 0.35);
          break;
        case 'lean':
          play('creak', 1);
          if (!calm()) slowmo = Math.max(slowmo, 0.3);
          break;
        case 'topple':
          play('topple');
          play('rumble', Math.min(1, e.count / 90));
          app.buzz([30, 40, 50]);
          // One word for the first wall of a stroke; the ones it takes with it speak for themselves.
          if (!finale && e.count > 30 && ++timbers === 1) shout('TIMBER', 'hot');
          rattle(true);
          break;
        case 'exit':
          play('bonus');
          break;
      }
    }
  };

  // ------------------------------------------------------- shot results

  let roofBefore = 0;
  let shotQuips = 0;

  // --------------------------------------------------------------- a hole

  /** Off the course: to the course's own page, or the front door for the daily round. */
  const leaveTo = (): void => (roundId === 'daily' ? app.go('title') : app.go('course', { id: course!.id }));

  /** A stroke has come to rest with the house still up: it is marked on the line, kept, and the caddie has a word. */
  const onStroke = (): void => {
    if (!hole || session.completed) return;
    const w = session.world;
    const before = lies[lies.length - 1] ?? holeStart;
    const up = w.standing();
    lies.push(up);
    line.mark(up);
    persist();
    houseVersion++;
    renderAll();
    if (session.failed || session.shotsLeft <= 0) return;
    const took = before - up;
    const near = rollOf(up) > 0.85;
    const pick = (lines: string[]): string => lines[shotQuips++ % lines.length] as string;
    const seq = shotSeq;
    const rested = performance.now();
    window.setTimeout(() => {
      // Not over the top of the caddie, if they have been asked in the meantime.
      if (seq !== shotSeq || finale || session.completed || askedAt > rested) return;
      say(
        near ? pick(['She is leaning on nothing. Finish it.', 'One good push.'])
          : took > 0.3 ? pick(['That is how you open a house.', 'Now that is a drive.'])
          : took > 0.12 ? pick(['Solid. Look what it left hanging.', 'She felt that one.'])
          : took > 0.03 ? pick(['Some brick. Not enough brick.', 'It is a hole. We wanted the wall.'])
          : pick(['Nothing leaned on that.', 'You hit the part that does not matter.', 'Find what is holding it up.']),
        3200,
      );
    }, 1100);
  };
  let holeStart = session.world.standing();

  /** How the putt is running: with the house as it comes down, and never quicker than a ball rolls. */
  const rollPutt = (now: number): void => {
    if (!putt || !finaleDone) return;
    const fallen = 1 - session.world.standing() / (TIPPING / 100);
    const k = Math.min(1, Math.max(0, (now - finaleAt - 250) / 2300));
    putt.roll(Math.min(1 - (1 - k) * (1 - k), 0.35 + 0.65 * Math.max(0, fallen)));
  };

  /**
   * Holed out. The house has passed the point of no return, so the rest of it goes, on a wide
   * camera, with a ball running at the cup across the foot of the screen. When the last of it is
   * down the ball drops, and only then is the score called. The score is on the card before any of
   * that, so walking away early never costs it. With reduced motion the house still comes down,
   * seen from the tee, and the ball is simply in the cup.
   */
  const onHoled = (): void => {
    if (!hole) return;
    const strokes = session.shotsUsed;
    lies.push(0);
    const mine = store.holedOut(hole, strokes);
    const carded = round ? store.cardGolf(round, strokes, false) : null;
    finale = true;
    finaleAt = performance.now();
    collapseView = null;
    line.roll(TIPPING / 100);
    line.sink();
    caption.classList.remove('show');
    strikeCall.classList.remove('show');
    window.setTimeout(() => {
      if (!finale || left) return;
      session.world.letGo();
      app.play('rumble', 1);
      app.buzz([30, 60, 30, 60, 40]);
      if (!calm()) {
        slowmo = Math.max(slowmo, 0.6);
        renderer.fx.shake = Math.min(1, renderer.fx.shake + 0.4);
      }
    }, 350);
    putt = createPutt(el, calm());
    const d = strokes - hole.par;
    const word = scoreName(strokes, hole.par);
    finaleDone = () => {
      putt?.drop();
      app.play('cup');
      app.buzz([14, 50, 10, 30, 8]);
      window.setTimeout(() => {
        if (left) return;
        el.classList.add('celebrate');
        const stamp = h('div', { class: `dd-stamp gh-stamp${strokes === 1 || d < 0 ? ' gold' : d === 0 ? ' even' : ''}`, 'aria-hidden': 'true' }, h('b', { text: word }), h('span', { text: strokes === 1 ? hole.name : `${strokes} strokes · par ${hole.par}` }));
        // Long names get smaller letters, never a cut-off word.
        stamp.style.setProperty('--fs', `${Math.round(Math.min(92, ((el.clientWidth || window.innerWidth) * 0.8) / (word.length * 0.5)))}px`);
        el.append(stamp);
        app.play(strokes === 1 || d < 0 ? 'houseDown' : d === 0 ? 'total' : 'bonus');
        if (d <= 0 || strokes === 1) app.play('gallery', strokes === 1 || d <= -2 ? 1.2 : d < 0 ? 0.8 : 0.35);
        if (strokes === 1) {
          confetti(110);
          window.setTimeout(() => (app.play('newBest'), confetti(70)), 900);
        } else if (d < 0) confetti(d <= -2 ? 90 : 50);
        if (strokes === 1 || d < 0) flash('rgba(255,214,102,0.5)');
        window.setTimeout(() => {
          stamp.remove();
          showHoled(strokes, false, mine, carded);
        }, strokes === 1 ? 3000 : d < 0 ? 2300 : 1900);
      }, 380);
    };
    renderAll();
  };

  /** Double par and the house is still up: the ball goes in the pocket, the score goes on the card, and the round walks on. */
  const onPickUp = (): void => {
    if (!hole) return;
    const strokes = session.shotsUsed;
    const carded = round ? store.cardGolf(round, strokes, true) : null;
    renderAll();
    window.setTimeout(() => {
      if (left) return;
      app.play('fail');
      showHoled(strokes, true, null, carded);
    }, 900);
  };

  const holeQuote = (strokes: number, up: boolean): string => {
    const d = strokes - (hole as HoleDef).par;
    const lines = up
      ? ['Pick it up. The house wins this one.', 'Put it in your pocket. We never saw a thing.']
      : strokes === 1
        ? ['One. I am going to need to sit down.']
        : d <= -2
          ? ['I would frame that, if there was a wall left.', 'They will be telling the next house about that.']
          : d === -1
            ? ['That will play.', 'I would not have hit it there. Glad you did.']
            : d === 0
              ? ['Par. Nobody ever bought a round for par.', 'Down in regulation. Could be prettier.']
              : d === 1
                ? ['One too many. The first one, if you ask me.', 'It was going to fall. You were just slow to ask.']
                : ['Ugly. It counts.', 'We do not have to tell anybody how many that took.'];
    return lines[(strokes + holeNo) % lines.length] as string;
  };

  /** What each stroke brought down, as the marks on a line: the read of the hole, after the fact. */
  const strokeLog = (strokes: number, up: boolean): HTMLElement | null => {
    if (lies.length !== strokes || lies[lies.length - 1] === holeStart) return null;
    let from = holeStart;
    const most = Math.max(0.01, ...lies.map((l, i) => (lies[i - 1] ?? holeStart) - l));
    const list = h(
      'ol',
      { class: 'gh-log', 'aria-label': 'What each stroke brought down' },
      ...lies.map((l, i) => {
        const last = i === lies.length - 1 && !up;
        const took = Math.round((from - l) * 100);
        from = l;
        const li = h('li', { 'aria-label': `Stroke ${i + 1}: ${last ? 'the rest' : `${took} percent`}` }, h('i', {}), h('span', { text: last ? `${took}%` : took ? `${took}%` : '0' }));
        li.style.setProperty('--h', String(Math.max(0.03, took / 100 / most)));
        if (last) li.classList.add('down');
        return li;
      }),
    );
    return h('div', {}, h('p', { class: 'dd-kicker gh-log-head', 'aria-hidden': 'true', text: strokes === 1 ? 'What it took down' : 'What each stroke took down' }), list);
  };

  /** The hole is over: what it was, how it went, where the round stands, and the next tee. */
  const showHoled = (strokes: number, up: boolean, mine: { best: boolean; before: number } | null, carded: ReturnType<typeof store.cardGolf> | null): void => {
    if (!hole || left) return;
    modal = true;
    const word = said(scoreName(strokes, hole.par, up));
    const record = mine?.best
      ? mine.before ? `Your best here, by ${mine.before - strokes === 1 ? 'a stroke' : `${mine.before - strokes} strokes`}` : null
      : mine?.before ? `Your best here is ${mine.before}` : null;
    const pure = session.pureShots;
    const facts = [`${strokes} stroke${strokes === 1 ? '' : 's'}, par ${hole.par}`, lies.length === strokes && pure ? (pure === strokes ? (strokes === 1 ? 'struck pure' : 'all pure') : `${pure} pure`) : ''].filter(Boolean).join(', ');
    const next = round && carded && !carded.over ? (holeInPlay(round) as HoleDef) : null;
    const actions = h('div', { class: 'sheet-actions stack' });
    if (round && next) actions.append(h('button', { class: 'btn primary lg', onClick: () => (s.close(), app.go('golf', { course: round.id })) }, h('span', { text: 'Next hole' }), h('small', { text: `${round.card.length + 1} · ${next.name} · par ${next.par}` })));
    else if (round && carded) actions.append(h('button', { class: 'btn primary lg', onClick: () => (s.close(), showRound(carded)) }, h('span', { text: 'Sign the card' })));
    else {
      actions.append(h('button', { class: 'btn primary lg', text: up || strokes > hole.par ? 'Try it again' : 'Play it again', onClick: () => (s.close(), restart()) }));
      actions.append(h('button', { class: 'btn ghost', text: course!.name, onClick: () => (s.close(), leaveTo()) }));
    }
    const body = h(
      'div',
      { class: 'sheet-body dd dd-sheet gh-done' },
      h('p', { class: 'dd-kicker', text: `${round ? `Hole ${holeNo} of ${round.holes.length}` : course!.name} · ${hole.name}` }),
      h('div', { class: 'dy-score' }, h('h2', { text: word }), round ? h('div', { class: 'gh-round' }, bigScore(roundToPar(round)), h('small', { text: carded?.over ? 'Round' : `Thru ${round.card.length}` })) : null),
      record ? h('p', { class: mine?.best ? 'dy-best' : 'dd-note', text: record }) : null,
      h('p', { class: 'dd-quote', text: holeQuote(strokes, up) }),
      strokeLog(strokes, up),
      h('p', { class: 'dd-lede', text: up ? `Double par and still ${Math.ceil(session.world.standing() * 100)}% standing. You card ${strokes}.` : `${facts}.` }),
      actions,
    );
    const s = sheet(body, () => {
      modal = false;
      renderAll();
    }, false);
  };

  /** The round is over: the card, signed. */
  const showRound = (carded: { best: boolean; before: { strokes: number } | null }): void => {
    if (!round) return;
    modal = true;
    const total = roundToPar(round);
    const daily = round.id === 'daily';
    app.play(carded.best && carded.before ? 'newBest' : 'total');
    if (total <= 0) {
      app.play('gallery', total < 0 ? 1.2 : 0.6);
      confetti(total < 0 ? 90 : 40);
    }
    const quote = total <= -3 ? 'I have seen crews with cranes do worse. Do not tell the crane.' : total < 0 ? 'Under par, and not a house left standing. That is a good day out.' : total === 0 ? 'Level. The course and you can both hold your heads up.' : total <= round.holes.length ? 'There are shots out there you left standing. You know which ones.' : 'You got round. The houses got some of their dignity.';
    const s = sheet(
      h(
        'div',
        { class: 'sheet-body dd dd-sheet dy-round-done' },
        h('p', { class: 'dd-kicker', text: daily ? 'Daily round' : 'Round over' }),
        h('div', { class: 'dy-score' }, h('h2', { text: daily ? 'All three down' : course!.name }), bigScore(total)),
        carded.best ? h('p', { class: 'dy-best', text: daily ? 'Your best today' : carded.before ? 'Course record. Yours.' : 'First card in the book' }) : carded.before ? h('p', { class: 'dd-note', text: `${daily ? 'Your best today' : 'Your best round here'} is ${carded.before.strokes}.` }) : null,
        h('p', { class: 'dd-quote', text: quote }),
        golfCard(round),
        h(
          'div',
          { class: 'sheet-actions' },
          h('button', { class: 'btn primary lg', text: 'Play again', onClick: () => (s.close(), store.teeOff(round.id), app.go('golf', { course: round.id })) }),
          h('button', { class: 'btn ghost', text: daily ? 'Home' : 'Courses', onClick: () => (s.close(), app.go(daily ? 'title' : 'courses')) }),
        ),
      ),
      () => (modal = false),
      false,
    );
  };

  const onShot = (r: ShotReport): void => {
    const q = r.quality;
    if (hole) return onStroke();
    // After a house shot the caddie is the one voice, and the line is about the roof.
    if (kind !== 'house') {
      if (q.headline) showHeadline(q.headline, '');
      if (q.chain >= CHAIN_SHOW) showHeadline(q.headline ?? 'chain', `${q.chain}-piece chain`);
    } else if (houseRec && q.chain >= CHAIN_SHOW && houseRec.bestChain > 0 && q.chain > houseRec.bestChain) {
      window.setTimeout(() => app.play('newBest'), 400);
    }
    window.setTimeout(() => chainEl.classList.remove('show'), 1600);
    if (kind === 'house' && houseRec && houseDef) {
      syncSections();
      // The caddie has a word after every shot that did not finish the job.
      const roofNow = session.world.roofSections();
      const gain = roofNow.down - roofBefore;
      stuck = gain > 0 ? 0 : stuck + 1;
      pt?.add('shot', { house: id, attempt: ptAttempt, shot: session.shotsUsed, ...ptFired, roof: [roofBefore, roofNow.down, roofNow.total], gain, stuck, left: session.shotsLeft });
      if (!session.completed && session.shotsLeft > 0) {
        const pick = (lines: string[]): string => lines[shotQuips++ % lines.length] as string;
        // Stuck where the caddie no longer points: once, a nudge to ask. Where it explains, the answer
        // then escalates to the surest spot; where it judges, the lean is the help and nothing escalates.
        const offer = caddieMode !== 'point' && stuck === ESCALATE_AFTER;
        const seq = shotSeq;
        window.setTimeout(
          () =>
            // Not if another shot is away by then, or this one finished the job (the finale speaks for itself).
            seq === shotSeq && !finale && !session.completed &&
            say(
              offer ? 'Two for nothing. Ask me before the next one.'
                : gain * 2 >= roofNow.total ? 'There goes half the roof.'
                : gain >= 2 ? pick(['Now you are talking.', `${gain} sections. Keep going.`])
                : gain === 1 ? pick(['One section down.', 'That is one. It felt that.'])
                : r.share > 0.03 ? pick(['Nice hole. Roof did not notice.', 'Lot of bricks. Same roof.'])
                : r.entered ? pick(['Through the window. The furniture is terrified.', 'Inside job. Wrong inside.'])
                : pick(['You got its attention.', 'The house is not worried yet.', 'Try the part that holds something up.']),
              3200,
            ),
          1700,
        );
      }
      roofBefore = roofNow.down;
      houseRec.bestChain = Math.max(houseRec.bestChain, q.chain);
      store.save();
    } else if (r.points > 0) {
      if (!q.headline) showHeadline('clean', `+${fmt(r.points)}`);
      else showHeadline(q.headline, `+${fmt(r.points)}`);
    }
    houseVersion++;
    pins = pinsFor(session);
    renderAll();
  };

  /**
   * The job is done: the rest of the house comes down. A beat for the last section to land, then
   * the bottom courses go (World.letGo) and the support solver brings everything above them down,
   * on a wide camera, with every roof section that lands ticking the bar up to full. Once it has
   * settled: the stamp, and the card. With reduced motion the house still comes down, seen from
   * the tee, without slow motion or shake.
   */
  const onComplete = (): void => {
    if (hole) return onHoled();
    if (!houseDef) return;
    ptEnd('end', { cleared: true });
    const stars = houseStars(houseDef, session.shotsUsed, session.allPure);
    const streetWasDone = store.streetDone;
    const next = store.completeHouse(houseDef, session.shotsUsed, stars);
    // The last roof on the street, the first time: the campaign is over, and it should feel it.
    const street = !streetWasDone && store.streetDone;
    persist();
    finale = true;
    finaleAt = performance.now();
    collapseView = null;
    window.setTimeout(() => {
      if (!finale) return;
      session.world.letGo();
      app.play('rumble', 1);
      app.play('houseDown');
      app.buzz([30, 60, 30, 60, 40]);
      if (!calm()) {
        slowmo = Math.max(slowmo, 0.9);
        renderer.fx.shake = Math.min(1, renderer.fx.shake + 0.5);
      }
    }, 900);
    finaleDone = () => {
      syncSections();
      el.classList.add('celebrate');
      const clutch = session.shotsLeft === 0;
      const word = street ? 'STREET IS DOWN' : clutch ? 'CLUTCH' : stars === 3 ? 'HERO SHOT' : stars === 2 ? 'ROOF IS DOWN' : 'DOWN. EVENTUALLY.';
      const stamp = h('div', { class: `dd-stamp${stars === 3 || clutch || street ? ' gold' : ''}`, 'aria-hidden': 'true' }, h('b', { text: word }), h('span', { text: street ? `All ${HOUSES.length} houses` : houseDef.name }));
      el.append(stamp);
      app.play('total');
      confetti(street ? 110 : stars === 3 ? 90 : stars === 2 ? 55 : 24);
      if (street) window.setTimeout(() => (app.play('total'), confetti(60)), 900);
      flash('rgba(255,214,102,0.5)');
      rattle(true);
      if (stars === 3) window.setTimeout(() => (app.play('earned'), confetti(60)), 700);
      window.setTimeout(() => {
        stamp.remove();
        el.classList.remove('celebrate');
        if (street) showStreetDone();
        else showHouseDone(next, stars);
      }, street ? 2600 : 1900);
    };
  };

  /** The caddie: dry, unimpressed, on your side. */
  // Where the caddie's lines start: by house and how often it has been played, so a run of par
  // finishes does not hear the same line every time.
  let quips = (houseDef ? store.houseIndex(houseDef.id) : 0) + (houseRec?.shots ?? 0);
  const caddie = (kind: 'three' | 'two' | 'one' | 'fail'): string => {
    const lines = {
      three: ['That will play.', 'I would not have hit that. Glad you did.', 'Do not let it go to your head.'],
      two: ['Par. Nobody ever bought a round for par.', 'Down is down. Could be prettier.'],
      one: ['Ugly. It counts.', 'We do not have to tell anybody how many that took.'],
      fail: ['Still standing. So is your pride, barely.', 'The house is laughing at you. I am only smiling.', 'You were never going to lay up. I know.'],
    }[kind];
    return lines[quips++ % lines.length] as string;
  };

  const showHouseDone = (next: HouseDef | undefined, stars: number): void => {
    if (!houseDef || !houseRec) return;
    modal = true;
    const used = session.shotsUsed;
    const par = houseDef.par;
    const readOk = used < par || (used === par && par === 1);
    // What the third star still wants: the read (fewer shots), clean strikes, or both.
    const chase = stars === 3 ? '' : readOk ? ' Three stars needs every strike pure.' : par > 1 ? ` Three stars takes ${par - 1}, every strike pure.` : ' Three stars takes one shot, struck pure.';
    // The card: what the house paid, and the shots left over, each worth a bonus.
    // Read once: the last of the finale's debris can still be scoring, and the card must add up.
    const demo = session.score;
    const left = session.shotsLeft;
    const bonus = left * SCORING.shotLeft;
    const total = demo + bonus;
    const totalEl = h('dd', { class: 'dd-tally-total', text: fmt(calm() ? total : demo) });
    const tally = h(
      'dl',
      { class: 'dd-tally' },
      h('dt', { text: 'Strikes' }),
      h('dd', { text: `${session.pureShots} of ${used} pure` }),
      h('dt', { text: 'Demolition' }),
      h('dd', { text: fmt(demo) }),
      h('dt', { text: left === 1 ? 'Shot left' : 'Shots left' }),
      h('dd', { class: left ? 'dd-tally-bonus' : '', text: left ? `${left} × ${SCORING.shotLeft} = +${fmt(bonus)}` : 'none' }),
      h('dt', { class: 'dd-tally-sum', text: 'Total' }),
      totalEl,
    );
    if (!calm() && bonus > 0) {
      // The bonus counts on to the total, a tick per step.
      let t0 = 0;
      let ticks = 0;
      const run = (): void => {
        t0 ||= performance.now();
        const k = Math.min(1, (performance.now() - t0) / 900);
        totalEl.textContent = fmt(demo + bonus * k);
        if (k < 1) {
          if (ticks++ % 3 === 0) app.play('countTick', k);
          requestAnimationFrame(run);
        } else app.play('bonus');
      };
      window.setTimeout(run, 450);
    }
    const body = h(
      'div',
      { class: 'sheet-body dd dd-sheet' },
      h('p', { class: 'dd-kicker', text: `House ${houseDef.number} · down` }),
      h('h2', { text: houseDef.name }),
      starRow(stars),
      h('p', { class: 'dd-quote', text: caddie(stars === 3 ? 'three' : stars === 2 ? 'two' : 'one') }),
      h('p', { class: 'dd-lede', text: `${roofJob(houseDef)}: done in ${used} shot${used === 1 ? '' : 's'}. Par is ${par}.${chase}` }),
      tally,
      houseRec.bestChain >= CHAIN_SHOW ? h('p', { class: 'dd-note', text: `Biggest chain here: ${houseRec.bestChain} pieces from one shot.` }) : null,
    );
    const actions = h('div', { class: 'sheet-actions stack' });
    if (next) actions.append(h('button', { class: 'btn primary lg', onClick: () => (s.close(), app.go('golf', { id: next.id })) }, h('span', { text: `Next house` })));
    actions.append(h('button', { class: `btn ${next ? 'ghost' : 'primary'}`, text: stars < 3 ? 'Go again for more stars' : 'Play it again', onClick: () => (s.close(), restart()) }));
    if (!next) actions.append(h('button', { class: 'btn ghost', text: 'The Street', onClick: () => (s.close(), app.go('houses')) }));
    playtestActions(actions, () => s.close(), !!next);
    body.append(actions);
    const s = sheet(body, () => {
      modal = false;
      renderAll();
    });
  };

  /** The whole street is down, the first time: the tally, and where the stars still are. */
  const showStreetDone = (): void => {
    if (!houseDef) return;
    modal = true;
    const total = store.streetStars;
    const most = HOUSES.length * 3;
    const chase = store.nextForStars;
    const short = HOUSES.filter((x) => (store.data.campaign.houses[x.id]?.stars ?? 0) < 3).length;
    const body = h(
      'div',
      { class: 'sheet-body dd dd-sheet' },
      h('p', { class: 'dd-kicker', text: `The Street · all ${HOUSES.length} houses down` }),
      h('h2', { text: 'Job done' }),
      h('p', { class: 'dd-quote', text: total === most ? 'Every roof, every star. I have nothing to add, and I always have something to add.' : 'Ten roofs with a golf club. I will tell the boss it was a wrecking ball.' }),
      h('p', { class: 'dd-total' }, h('b', { text: `${total}` }), h('span', { text: ` of ${most} stars` })),
      h('p', { class: 'dd-lede', text: total === most ? 'Every house at its best. The Daily Demo has a new house each day.' : `${short} house${short === 1 ? '' : 's'} still ${short === 1 ? 'has' : 'have'} a star in ${short === 1 ? 'it' : 'them'}. Fewer shots earn it.` }),
    );
    const actions = h('div', { class: 'sheet-actions stack' });
    if (chase && total < most) actions.append(h('button', { class: 'btn primary lg', onClick: () => (s.close(), app.go('golf', { id: chase.id })) }, h('span', { text: 'Go for three stars' }), h('small', { text: `House ${chase.number} · ${chase.name}` })));
    actions.append(h('button', { class: `btn ${total < most ? 'ghost' : 'primary lg'}`, text: 'The Street', onClick: () => (s.close(), app.go('houses')) }));
    actions.append(h('button', { class: 'btn ghost', text: 'Home', onClick: () => (s.close(), app.go('title')) }));
    body.append(actions);
    const s = sheet(body, () => {
      modal = false;
      renderAll();
    });
  };

  const onFail = (): void => {
    if (hole) return onPickUp();
    if (!houseDef) return;
    ptEnd('end', { cleared: false });
    const { down, total } = session.world.roofSections();
    window.setTimeout(() => {
      app.play('fail');
      modal = true;
      const body = h(
        'div',
        { class: 'sheet-body dd dd-sheet' },
        h('p', { class: 'dd-kicker', text: `House ${houseDef.number} · out of shots` }),
        h('h2', { text: 'Still standing' }),
        h('p', { class: 'dd-quote', text: caddie('fail') }),
        h('p', { class: 'dd-lede', text: down > 0 ? `${down} of ${total} roof sections came down. The job needed ${houseDef.roof >= total ? 'all of them' : houseDef.roof}.` : 'The roof never moved.' }),
        h('p', { class: 'dd-note', text: 'Each roof section sits on the top of the wall under it and on the ridge between the gable ends. Take enough of that away and it has nowhere to stay. Inspect shows where the load runs; the caddie will help if you ask.' }),
      );
      const actions = h('div', { class: 'sheet-actions stack' });
      actions.append(h('button', { class: 'btn primary lg', onClick: () => (s.close(), restart()) }, h('span', { text: 'Try again' })));
      actions.append(h('button', { class: 'btn ghost', text: 'The Street', onClick: () => (s.close(), app.go('houses')) }));
      playtestActions(actions, () => s.close(), false);
      body.append(actions);
      const s = sheet(body, () => {
        modal = false;
        renderAll();
      });
    }, 900);
  };

  const finishRun = (): void => {
    if (resultShown || !session.result) return;
    resultShown = true;
    const best = store.finish(level, session.result);
    window.setTimeout(() => showResults(best), 800);
  };

  const showResults = (best: { newScore: boolean; newStars: boolean; first: boolean }): void => {
    const r = session.result;
    if (!r) return;
    modal = true;
    const isScore = level.mode === 'score';
    const isDaily = kind === 'daily';
    const title = isDaily ? 'Daily Demo' : isScore ? (r.medal ? ['', 'Bronze', 'Silver', 'Gold'][r.medal] + ' medal' : 'Run over') : r.complete ? 'Challenge done' : 'Out of shots';
    app.play(r.complete && (r.stars > 0 || !isScore) ? 'total' : 'fail');
    if (!best.first && (best.newScore || best.newStars)) window.setTimeout(() => app.play('newBest'), 500);
    const idx = CAMPAIGN.findIndex((l) => l.id === level.id);
    const next = idx >= 0 ? CAMPAIGN[idx + 1] : undefined;
    const rec = store.peek(level);
    const facts: Array<[string, string]> = [
      ['Score', fmt(r.score)],
      ['Destruction', `${Math.floor(session.world.destruction() * 100)}%`],
      ['Shots', level.mode === 'campaign' || level.mode === 'precision' ? `${r.shots} (par ${level.par})` : String(r.shots)],
    ];
    if (rec?.bestScore) facts.push([isDaily ? 'Best today' : 'Personal best', fmt(rec.bestScore)]);
    const starsEl = h('div', { class: 'dd-stars', 'aria-label': `${r.stars} of 3` });
    for (let i = 0; i < 3; i++) starsEl.append(h('span', { class: `star${i < r.stars ? ' on' : ''}`, html: ICON.star }));
    const body = h(
      'div',
      { class: 'sheet-body dd dd-sheet' },
      h('p', { class: 'dd-kicker', text: isDaily ? level.id.slice(6) : level.number }),
      h('h2', { text: title }),
      !isScore && !isDaily && !r.complete ? h('p', { class: 'dd-lede', text: level.objectives.map((o) => `${objectiveText(o)}: ${session.progress(o)[0]} of ${session.progress(o)[1]}`).join(' · ') }) : null,
      (r.complete && !isDaily) || isScore ? starsEl : null,
      !best.first && (best.newScore || best.newStars) ? h('p', { class: 'dd-best', text: best.newStars ? 'New best: more stars' : 'New best score' }) : null,
      h('dl', { class: 'dd-facts' }, ...facts.flatMap(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })])),
      isDaily ? dailyHistory() : null,
      isScore ? h('p', { class: 'dd-note', text: `Medals: bronze ${fmt(level.medals?.[0] ?? 0)}, silver ${fmt(level.medals?.[1] ?? 0)}, gold ${fmt(level.medals?.[2] ?? 0)}.` }) : null,
      r.complete && !isScore && !isDaily && r.stars < 3 ? h('p', { class: 'dd-note', text: `Three stars: finish in ${level.par} shot${level.par === 1 ? '' : 's'} or fewer.` }) : null,
    );
    const actions = h('div', { class: 'sheet-actions stack' });
    if (r.complete && next && level.mode === 'campaign' && store.isOpen(next)) actions.append(h('button', { class: 'btn primary', text: `Next: ${next.title}`, onClick: () => (s.close(), app.go('golf', { id: next.id })) }));
    actions.append(h('button', { class: `btn ${r.complete && next ? 'ghost' : 'primary'}`, text: isDaily ? 'Play again' : r.complete ? 'Play again' : 'Try again', onClick: () => (s.close(), restart()) }));
    actions.append(h('button', { class: 'btn ghost', text: isDaily ? 'Home' : 'Challenges', onClick: () => (s.close(), app.go(isDaily ? 'title' : 'challenges')) }));
    body.append(actions);
    const s = sheet(body, undefined, false);
  };

  /** The last week of daily bests, once there is more than today's to compare. */
  const dailyHistory = (): HTMLElement | null => {
    const days = Object.entries(store.data.daily)
      .filter(([, r]) => r.bestScore > 0)
      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
      .slice(0, 7);
    if (days.length < 2) return null;
    const top = Math.max(1, ...days.map(([, r]) => r.bestScore));
    return h(
      'div',
      { class: 'dd-history' },
      h('h3', { text: 'Your last days' }),
      h('ol', {}, ...days.map(([d, r]) => h('li', {}, h('span', { text: d.slice(5).replace('-', '/') }), h('i', { style: `--w:${(r.bestScore / top).toFixed(3)}` }), h('b', { text: fmt(r.bestScore) })))),
    );
  };

  // ------------------------------------------------------------- intro

  const openIntro = (): void => {
    modal = true;
    const intro = level.introduces;
    const introName = intro ? (intro in BALLS ? `${BALLS[intro as BallId].name} ball` : POWERUPS[intro as PowerUpId].name) : '';
    const introBlurb = intro ? (intro in BALLS ? BALLS[intro as BallId].blurb : POWERUPS[intro as PowerUpId].blurb) : '';
    const body = h(
      'div',
      { class: 'sheet-body dd dd-sheet' },
      h('p', { class: 'dd-kicker', text: level.mode === 'score' ? 'Score Attack' : level.mode === 'precision' ? 'Precision' : `Challenge ${level.number}` }),
      h('h2', { text: level.title }),
      h('p', { class: 'dd-lede', text: level.blurb }),
      level.objectives.length ? h('ul', { class: 'dd-goals' }, ...level.objectives.map((o) => h('li', { text: objectiveText(o) }))) : null,
      Number.isFinite(level.shots) ? h('p', { class: 'dd-note', text: `${level.shots} shots${level.mode === 'score' ? '' : `. Par ${level.par} for three stars`}.` }) : null,
      intro ? h('div', { class: 'dd-new' }, h('b', { text: `New: ${introName}` }), h('span', { text: introBlurb })) : null,
      h('div', { class: 'sheet-actions' }, h('button', { class: 'btn primary lg', text: 'Start', onClick: () => (s.close(), app.play('select')) })),
    );
    const s = sheet(body, () => {
      modal = false;
      if (intro && intro in BALLS) selectBall(intro as BallId);
    });
  };

  const openPause = (): void => {
    if (resultShown || paused) return;
    endPull();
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
          renderer.reducedMotion = app.reducedMotion;
          btn.classList.toggle('on', app.save.settings[key]);
          btn.setAttribute('aria-checked', String(app.save.settings[key]));
        },
      });
      return h('div', { class: 'setting-row' }, h('b', { text }), btn);
    };
    const actions = h('div', { class: 'sheet-actions stack' }, h('button', { class: 'btn primary', text: 'Resume', onClick: () => s.close() }));
    if (hole) {
      if (!round) actions.append(h('button', { class: 'btn ghost', text: 'Start this hole again', onClick: () => (s.close(), restart()) }));
      actions.append(h('button', { class: 'btn ghost', text: course!.name, onClick: () => (s.close(), leaveTo()) }));
    } else if (kind === 'house') {
      actions.append(h('button', { class: 'btn ghost', text: 'The Street', onClick: () => (s.close(), app.go('houses')) }));
      actions.append(h('button', { class: 'btn ghost', text: 'Start this house again', onClick: () => (s.close(), restart()) }));
    } else {
      actions.append(h('button', { class: 'btn ghost', text: kind === 'sandbox' ? 'Rebuild the house' : 'Restart', onClick: () => (s.close(), restart()) }));
      if (kind === 'challenge') actions.append(h('button', { class: 'btn ghost', text: 'Challenges', onClick: () => (s.close(), app.go('challenges')) }));
    }
    actions.append(h('button', { class: 'btn ghost', text: 'Home', onClick: () => (s.close(), app.go(hole ? 'title' : 'classic-golf')) }));
    // ?playtest only: the scores and the record, on screen. Never a file (playtest.ts).
    if (ptLog) actions.append(h('button', { class: 'btn ghost', text: `Playtest summary (${ptLog.entries.length})`, onClick: () => (s.close(), showPlaytest()) }));
    const body = h('div', { class: 'sheet-body dd dd-sheet' }, h('h2', { text: 'Paused' }), h('p', { class: 'dd-lede', text: hole ? `Hole ${holeNo} · ${hole.name} · par ${hole.par}` : houseDef ? `${houseDef.number} · ${houseDef.name}` : level.title }), round ? golfCard(round) : null, toggle('Sound', 'sound'), toggle('Vibration', 'haptics'), toggle('Reduce motion', 'reducedMotion'), actions);
    const s = sheet(body, () => {
      paused = false;
    });
  };

  /**
   * ?playtest: when a house ends, the way back to the houses list (a cleared house otherwise
   * offers only the next house, which a playtest does not play) and, when the session is
   * recorded, the summary, so the facilitator need not know to tap past the sheet to pause.
   */
  const playtestActions = (actions: HTMLElement, close: () => void, houses: boolean): void => {
    if (houses && playtestFlags(location.search).houses) actions.append(h('button', { class: 'btn ghost', text: 'The Street', onClick: () => (close(), app.go('houses')) }));
    if (ptLog) actions.append(h('button', { class: 'btn ghost', text: `Playtest summary (${ptLog.entries.length})`, onClick: () => (close(), showPlaytest()) }));
  };

  /**
   * ?playtest: what the facilitator copies onto the observation sheet, worked out from the record
   * in this page, and the record itself to look through. Nothing is saved or sent: closing the
   * tab discards it all.
   */
  const showPlaytest = (): void => {
    if (!ptLog) return;
    paused = true;
    const pct = (n: number, d: number): string => (d ? `${n} of ${d} (${Math.round((100 * n) / d)}%)` : '0 of 0');
    const row = (k: string, v: string): HTMLElement => h('div', { class: 'pt-row' }, h('span', { text: k }), h('b', { text: v, class: v.length > 18 ? 'pt-long' : '' }));
    const house = (x: HouseSummary): HTMLElement => {
      const def = getHouse(x.house);
      const results = x.results.map((r) => `${r.attempt}: ${r.open ? 'in progress' : r.cleared === null ? 'left' : r.cleared ? 'cleared' : 'not cleared'}, ${r.shots} shot${r.shots === 1 ? '' : 's'}, ${r.roof} roof down`).join('; ');
      const corner = x.corner.map((c) => `t ${c.t} (attempt ${c.attempt}): moved toward ${c.toward === null ? 'n/a' : c.toward ? 'yes' : 'no'}; reached ${c.reached === null ? 'n/a' : c.reached ? 'yes' : 'no'}${c.stillHigh ? ', still too high' : c.stillLow ? ', still too low' : ''}`);
      return h(
        'section',
        { class: 'pt-house' },
        h('h3', { text: def ? `${def.number} · ${def.name}` : x.house }),
        row('Lean answers followed by an aim', String(x.eligible)),
        row('Aim moved the way it said', pct(x.followed, x.eligible)),
        row('Of those, next reading better', pct(x.followedImproved, x.followedRead)),
        row('All followed by an aim, next reading better', pct(x.eligibleImproved, x.eligibleRead)),
        row('No aim after it (behaviour only)', String(x.noNextAim)),
        row('Named no direction (not scored)', String(x.noDirection)),
        row('Next action R / U / S / A / none', `${x.next.R} / ${x.next.U} / ${x.next.S} / ${x.next.A} / ${x.next.none}`),
        row('Asks per shot (median)', x.asksPerShot === null ? 'no shots' : String(x.asksPerShot)),
        row('Corner answers', String(x.corner.length)),
        ...corner.map((c) => h('p', { class: 'pt-note', text: c })),
        row('Attempts', results || 'not finished'),
      );
    };
    const judged = summarize(ptLog.entries).filter((x) => ptLog.entries.some((e) => e.house === x.house && e.type === 'start' && e.caddie === 'judge'));
    // The record opens at the foot of the summary: bring it up into view, or on a phone tapping
    // it would seem to do nothing.
    const record = h('details', { class: 'pt-record' }, h('summary', { text: 'The record' }), h('pre', { text: ptLog.json() }));
    record.addEventListener('toggle', () => {
      if (record.open) record.scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' });
    });
    const body = h(
      'div',
      { class: 'sheet-body dd dd-sheet pt-summary' },
      h('h2', { text: 'Playtest summary' }),
      h('p', { class: 'dd-lede', text: `Condition: ${ptLog.judge}. ${ptLog.entries.length} entries, kept on this page only. The record is never saved or sent; closing or reloading the tab discards it.` }),
      ...(judged.length ? judged.map(house) : [h('p', { class: 'dd-note', text: 'No judge house played on this page yet.' })]),
      record,
      h('div', { class: 'sheet-actions stack' }, h('button', { class: 'btn primary', text: 'Back to the game', onClick: () => s.close() })),
    );
    const s = sheet(body, () => {
      paused = false;
    });
  };

  // ------------------------------------------------------------ restart

  const wire = (): void => {
    session.onShot = onShot;
    session.onComplete = onComplete;
    session.onFail = onFail;
  };
  const restart = (): void => {
    endPull();
    document.querySelectorAll('.sheet-wrap').forEach((s) => s.remove());
    ptEnd('leave');
    session = build();
    if (!job) store.started(level);
    wire();
    renderer.load(session.world);
    pins = pinsFor(session);
    weak = [];
    caddieFound = null;
    caddieSearch = null;
    caddieAsked = null;
    caddieBtn.classList.remove('on');
    houseVersion++;
    resultShown = false;
    roofBefore = 0;
    stuck = 0;
    landed.clear();
    line.reset();
    lies = [];
    putt?.remove();
    putt = null;
    el.classList.remove('celebrate');
    finale = false;
    finaleDone = null;
    collapseView = null;
    slowmo = 0;
    slowRate = SLOW_RATE;
    strikeCall.classList.remove('show');
    renderer.snapCamera();
    ptStart();
    roofShouted = 0;
    hypeAt = 0;
    booms = 0;
    modal = false;
    paused = false;
    ball = 'standard';
    headline.classList.remove('show');
    predDirty = true;
    app.play('tap');
    renderAll();
  };

  const renderAll = (): void => {
    renderCard();
    renderTray();
    el.classList.toggle('flying', session.phase !== 'aim');
    fireBtn.disabled = blocked();
  };

  // ------------------------------------------------------------ saving

  /** Writes the progress (each attempt starts on a fresh house, so there is no damage to keep). */
  const persist = (): void => {
    if (hole && round && holeInPlay(round) === hole && !session.completed && !session.failed) {
      if (session.phase === 'aim') round.damage = session.world.damage();
      store.save();
    }
    if (houseDef) store.save();
  };
  const onHide = (): void => {
    if (document.visibilityState === 'hidden') persist();
  };
  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', persist);

  // --------------------------------------------------------------- loop

  let raf = 0;
  let last = performance.now();
  let acc = 0;
  let liveTier: Tier = 0;
  let chainShown = 0;
  const frame = (now: number): void => {
    raf = requestAnimationFrame(frame);
    if (perf.frames.push(now - last) > 240) perf.frames.shift();
    const realDt = Math.max(0, Math.min(0.05, (now - last) / 1000));
    last = now;
    const w = canvas.clientWidth || window.innerWidth;
    const hh = canvas.clientHeight || window.innerHeight;
    if (renderer.width !== w || renderer.height !== hh) {
      renderer.resize(w, hh);
      renderer.snapCamera();
      // On a phone on its side the HUD is a column on the left: frame the house beside it.
      const side = w > hh && hh <= 540;
      renderer.setInsetLeft(side ? card.getBoundingClientRect().right + 8 : 0);
    }
    let scale = paused || held ? 0 : 1;
    if (slowmo > 0) {
      slowmo -= realDt;
      scale *= slowRate;
      if (slowmo <= 0) slowRate = SLOW_RATE;
    }
    acc += realDt * scale;
    let steps = 0;
    while (acc >= DT && steps < 12) {
      session.step();
      acc -= DT;
      steps++;
    }
    if (steps >= 12) acc = 0;
    const events = session.takeEvents();
    if (events.length) {
      renderer.ingest(events);
      sounds(events);
      if (hidden.size) for (const e of events) if ((e.t === 'break' || e.t === 'release') && hidden.has(e.part)) reveal(e.part);
      const q = session.liveQuality();
      if (q && q.chain >= CHAIN_SHOW && q.chain !== chainShown) {
        // Each new piece in the chain ticks, climbing in pitch as it grows.
        if (q.chain > chainShown) app.play('countTick', Math.min(1, q.chain / 150));
        chainShown = q.chain;
        chainNum.textContent = String(q.chain);
        chainEl.classList.add('show');
        chainEl.classList.toggle('big', q.chain >= 40);
        chainEl.classList.toggle('huge', q.chain >= 150);
        hype(q.chain);
        chainEl.classList.remove('tick');
        void chainEl.offsetWidth;
        chainEl.classList.add('tick');
      }
      if (q) {
        // In the houses the roof is the story: shot tags stay off screen (score modes show them).
        if (q.headline && !job) showHeadline(q.headline);
        if (q.tier > liveTier) reactTo(q.tier, q.headline);
        liveTier = Math.max(liveTier, q.tier) as Tier;
      }
      if (events.some((e) => e.t === 'break' || e.t === 'release' || e.t === 'knock')) renderCard();
    }
    if (session.phase !== 'flight') {
      liveTier = 0;
      chainShown = 0;
    }
    // The collapse camera goes home once what it came for has settled (or after a while regardless).
    if (collapseView) {
      const quiet = session.phase === 'aim' && session.world.activeDebris === 0;
      if ((quiet && now - collapseAt > 900) || now - collapseAt > 6000) collapseView = null;
    }
    if (bannerLater && !collapseView && renderer.atTee()) {
      const [title, line, swatch] = bannerLater;
      bannerLater = null;
      showBanner(title, line, swatch);
    }
    // While the camera is in on a collapse, the counters step aside so the roof can be seen.
    el.classList.toggle('cam', !!collapseView || (finale && !calm()));
    // The finale ends when the house has finished coming down (or after a long while regardless).
    if (putt) rollPutt(now);
    if (finale && finaleDone && now - finaleAt > 2200 && (session.world.settled || now - finaleAt > 9000)) {
      const done = finaleDone;
      finaleDone = null;
      done();
    }
    if (drag || (keySwing && session.phase === 'aim' && !blocked())) drawTempo(now);
    else if (pulseShown) hidePulse();
    const aiming = session.phase === 'aim';
    const showGuide = aiming && !blocked() && (!!drag || keyAim);
    if (aiming && predDirty) {
      const t0 = performance.now();
      aimed = shotAt(session.world, ball, aim.target, aim.pull, session.mods());
      prediction = showGuide ? predict(session.world, aimed.shot, session.mods(), 4) : null;
      perf.aimWork = performance.now() - t0;
      predDirty = !showGuide;
      if (drag) drawPull(Number(knob.getAttribute('cx')), Number(knob.getAttribute('cy')));
    }
    // Keyboard aiming: the pull ring sits on the aim mark, the knob below it at the pull.
    if (keyMode && keyAim && !drag && showGuide) {
      const at = ringAt();
      if (at) drawPull(at.x, at.y + 30 + aim.pull * 60);
    } else if (!drag && svg.classList.contains('keys')) endPull();
    // Inspect's reading first, then the caddie's, in one small slice of the frame, and only on a still house.
    if (aiming && session.world.pending.size === 0) {
      const sliceEnd = performance.now() + FRAME_SLICE_MS;
      if (inspecting) updateInspection(performance.now(), sliceEnd);
      if (kind !== 'challenge') stepCaddie(sliceEnd);
    }
    // A verdict is about one shot: once that shot is no longer lined up, it comes down.
    if (verdictFor && !(fresh(verdictFor.shot) && caption.textContent === verdictFor.text)) {
      if (caption.textContent === verdictFor.text) caption.classList.remove('show');
      verdictFor = null;
    }
    if (session.phase === 'done') finishRun();
    const view: ViewState = {
      phase: session.phase,
      ball,
      yaw: aimed?.shot.yaw ?? 0,
      pitch: aimed?.shot.pitch ?? 10,
      power: drag || keyAim ? aim.pull : aiming ? 0.1 : 1,
      prediction: showGuide ? prediction : null,
      guideFull: teach,
      guideStretch: GUIDE_STRETCH,
      golfers: session.armed.has('golfers') || (!aiming && session.world.balls.some((b) => b.golfer > 0 && b.alive)) ? 3 : 1,
      inspect: inspecting && aiming ? inspection : null,
      zoom: false,
      pins: aiming ? pins : [],
      weak: aiming ? weak : [],
      target: aiming && aimedOnce ? aim.target : null,
      collapse: collapseView,
      finale: finale && !calm(),
    };
    renderer.update(realDt * scale, view);
    renderer.render();
  };

  wire();
  ptStart();
  renderAll();
  if (kind === 'challenge') openIntro();
  if (hole) {
    hint.textContent = hole.hint;
    line.roll(session.world.standing());
    if (round && !untouched(round) && round.strokes) line.mark(session.world.standing());
    teeSign(el, round ? `Hole ${holeNo} of ${round.holes.length}` : course!.name, hole.name, hole.par);
  }
  if (houseDef) {
    const caddieNote = houseDef.caddie === 'explain' ? ' The caddie only says where to look now.' : houseDef.caddie === 'judge' ? ' The caddie only judges your shot now: tap the spot you would hit, then ask.' : '';
    hint.textContent = `${houseDef.hint} Red gas bottles set each other off, and ${hidden.size} special balls hide in its bricks.${caddieNote}`;
    renderFinds();
  } else if (kind === 'daily') hint.textContent = level.blurb;
  else if (kind === 'sandbox') hint.textContent = 'Every special ball, unlimited. Pause to put the house back up.';
  if (!store.data.coached && job) coach.classList.remove('hidden');
  raf = requestAnimationFrame(frame);

  // ?perf: the timings above, in a corner, labelled with how the page was opened.
  let perfTimer = 0;
  if (new URLSearchParams(location.search).has('perf')) {
    const box = h('pre', { class: 'dd-perf', 'aria-hidden': 'true' });
    el.append(box);
    const home = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const ms = (n: number): string => n.toFixed(1);
    perfTimer = window.setInterval(() => {
      const f = [...perf.frames].sort((a, b) => a - b);
      const p95 = f[Math.floor(f.length * 0.95)] ?? 0;
      box.textContent = [
        `${id} ${home ? 'home screen' : 'browser'} ${window.innerWidth}x${window.innerHeight}`,
        `frame p95 ${ms(p95)} max ${ms(f[f.length - 1] ?? 0)}`,
        `aim ${ms(perf.aimWork)}`,
        `inspect ${ms(perf.inspectWork)} in ${perf.inspectFrames}f, ${ms(perf.inspectWall)} wall`,
        `caddie ${ms(perf.caddieWork)} in ${perf.caddieFrames}f, ${ms(perf.caddieWall)} wall`,
        `ask to answer ${ms(perf.askToAnswer)}`,
      ].join('\n');
    }, 500);
  }

  // Automation hook for the smoke test.
  (window as unknown as { __golf?: unknown }).__golf = {
    get session() {
      return session;
    },
    aim,
    renderer,
    store,
    /** Shoots the shot lined up, struck as given (default: pure). */
    fire: (strike = 0) => fire(strike),
    /** Stops time in the world (and starts it again), with no pause sheet: frame-exact screenshots. */
    hold(on: boolean) {
      held = on;
    },
    selectBall,
    restart,
    persist,
    togglePowerup,
    inspect: (on: boolean) => toggleInspect(on),
    askCaddie,
    get caddie() {
      return { weak, searching: !!caddieAsked, mode: caddieMode, ready: caddieReady(), stuck };
    },
    get inspection() {
      return inspection;
    },
    /** Where the presentation is: the collapse camera, the finale, the sections the bar has counted. */
    get show() {
      return { putt: !!putt, collapse: collapseView, finale, landed: landed.size, atTee: renderer.atTee() };
    },
    perf,
    /** Points the shot at a world point with the real controls (tests and the smoke run). */
    aimAt(x: number, y: number, z: number, pull = 0.85): boolean {
      aim.target = { x, y, z };
      aim.pull = pull;
      aimedOnce = true;
      keyAim = true;
      predDirty = true;
      return shotAt(session.world, ball, aim.target, pull, session.mods()).reach;
    },
    hidden,
    /** Golf: the round under way and the hole on screen. */
    round,
    hole,
    /** The ?playtest record, or null. */
    get playtest() {
      return ptLog;
    },
  };

  // The range is never quite still: a gust every few seconds, overlapping so it does not cut out.
  const windTimer = window.setInterval(() => { if (!document.hidden) app.play('wind', 0.55); }, 5000);
  app.play('wind', 0.45);

  return {
    el,
    destroy: () => {
      ptEnd('leave');
      // Walking off with the ball in the air: the stroke is played out, so what it did is kept with it.
      if (round && session.phase === 'flight') for (let i = 0; i < 2400 && session.phase === 'flight'; i++) session.step();
      left = true;
      persist();
      window.clearInterval(perfTimer);
      window.clearInterval(windTimer);
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', persist);
      document.removeEventListener('gesturestart', stopGesture);
      window.clearTimeout(captionTimer);
      window.clearTimeout(headlineTimer);
      window.clearTimeout(bannerTimer);
      document.querySelectorAll('.sheet-wrap').forEach((s) => s.remove());
      renderer.dispose();
    },
  };
}
