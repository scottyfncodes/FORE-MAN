import * as THREE from 'three';
import { BALLS, type BallId } from '../sim/balls';
import { MATERIALS } from '../sim/materials';
import { DEG } from '../sim/math';
import { PartState, type Part } from '../sim/parts';
import type { Prediction } from '../sim/aim';
import type { ClubId } from '../sim/shot';
import { golferSpots, type SimEvent, type World } from '../sim/world';
import { MOODS, type Mood, type MoodId } from '../../foreman/render/mood';
import { noise2 } from '../../foreman/render/noise';
import { buildRange, type Range } from '../../foreman/render/range';
import { reflect, skyReflections } from '../../foreman/render/sky';
import { SHADOW } from '../../foreman/render/shadow';
import { chamferBox, wallBox } from './chamfer';
import { Cracks } from './cracks';
import { Signs } from './signs';
import { buildEnv, type Env } from './env';
import { Breaks, loadFracture } from './fracture';
import { Fx } from './fx';
import { buildBird, buildCat, buildGolfer, buildModel, buildSquirrel } from './models';
import { Governor, heldRatio, holdRatio } from './governor';
import { aimPose, dynamitePose, titlePose, type TitleInset } from './pose';
import { TILE_BARRELS, interiorShade, patchInterior, patchSurface, surfaceAttribute, surfaceShadow, type InteriorShade } from './surface';

/**
 * Renders a golf demolition world with three.js. Reads the simulation, never
 * writes to it. Bricks and other box parts are instanced (one draw call per
 * size and material class); furniture and garden pieces are single merged
 * meshes. Walls stay solid: the inside shows only through glass and through
 * the holes a ball knocks, and it is shaded darker than the facade so a hole
 * reads as a hole from the tee.
 */

export interface ViewState {
  phase: 'aim' | 'flight' | 'done' | 'intro';
  /** The title: a level view from behind the golfer, framed in what the panel leaves clear. */
  title?: TitleInset;
  ball: BallId;
  yaw: number;
  pitch: number;
  power: number;
  prediction: Prediction | null;
  /** The whole flight to the first thing it touches, with the contact ring; or only the first stretch of it. */
  guideFull: boolean;
  /** Without the full guide: how much of the flight to show (m along it), fading out. */
  guideStretch: number;
  golfers: number;
  /** The structural inspection view, when it is on. */
  inspect?: Inspection | null;
  zoom: boolean;
  /** Parts to mark with a pin (objective targets). */
  pins: number[];
  /** Weak points: standing parts whose loss would bring a lot down. They pulse while aiming. */
  weak?: number[];
  /** The point the player is aiming at, marked while aiming. */
  target?: { x: number; y: number; z: number } | null;
  /** A roof section giving way: the camera eases toward it (CollapseView), until it is cleared. */
  collapse?: CollapseView | null;
  /** The house coming down at the end: a wide view of all of it. */
  finale?: boolean;
  /** Dynamite Golf: the view holds still on the whole stick plane (traps, sky and all). */
  dynamite?: { trapX: number; planeZ: number; ceiling: number; apex?: { y: number; z: number } } | null;
}

/** Where a collapse is and how big (pieces in it): a bigger one is framed wider. */
export interface CollapseView {
  x: number;
  y: number;
  z: number;
  size: number;
}

/**
 * The inspection view: the house coloured by the load each part carries
 * against what it can take (from the solver), the roof sections by how much
 * wall they have left under them, and the spot being aimed at with what could
 * fall with it.
 */
export interface Inspection {
  /** Changes whenever the house or the spot changes, so the colours are worked out again. */
  version: number;
  /** What a ball knocks out where it first lands. */
  patch: number[];
  /** What the shared forecast (World.forecast, as the caddie judges it) expects to fall from the structure alone. */
  sure: number[];
  /** What could follow only if a gas bottle goes: the less certain part. */
  chained: number[];
  /** Where the ball first meets something (marked), or null. */
  at: { x: number; y: number; z: number } | null;
  /** Placed shots: what each leg is worth to the house (sim/stability.ts), instead of the solver's loads. */
  press?: Float32Array;
}

/** The ball each club is played with. */
export const CLUB_BALL: Record<ClubId, BallId> = { blast: 'blast', drill: 'heavy', sweep: 'power' };

/**
 * Inspection colours. The house goes a plain concrete grey so the load reads as a drawing, not
 * as brick: pale where a part carries little, orange as it works, deep red at its limit. Parts
 * that carry nothing (glass, frames, the door) sit back in a darker grey. The spot being aimed at
 * is ink; what the shared forecast expects to fall with it is teal, a colour nothing else in the
 * view uses, and what could follow only if the gas goes is the same teal, lighter.
 */
const LOAD_LOW = new THREE.Color(0xdcded8);
const LOAD_MID = new THREE.Color(0xe5813b);
const LOAD_HIGH = new THREE.Color(0x9e1b14);
const INSPECT_PLAIN = 0xa9ada7;
const INSPECT_PATCH = 0x231d17;
const INSPECT_RESTS = 0x177d75;
const INSPECT_CHAIN = 0xa3ded5;

/** Load against capacity (0..1, 1 = at its limit) as a colour. Light work stays pale. */
export function loadColor(t: number, out: THREE.Color): THREE.Color {
  const k = Math.max(0, Math.min(1, t));
  if (k < 0.25) return out.copy(LOAD_LOW);
  return k < 0.65 ? out.copy(LOAD_LOW).lerp(LOAD_MID, (k - 0.25) / 0.4) : out.copy(LOAD_MID).lerp(LOAD_HIGH, (k - 0.65) / 0.35);
}

interface Inst {
  mesh: THREE.InstancedMesh;
  index: number;
}

const SHELL_KINDS = new Set(['brick', 'foundation', 'partition', 'lintel']);
/** The axis a piece of wall is laid through: the way you would look to see the other side of it. */
const through = (p: Part): number => (p.wall === 'left' || p.wall === 'right' || p.kind === 'partition' ? 0 : 2);
const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const tmpC = new THREE.Color();
const X_AXIS = new THREE.Vector3(1, 0, 0);
const WHITE_HOT = new THREE.Color(0xfff6dc);
const WEAK = new THREE.Color(0xffd21f);

function ballTexture(base: number, accent: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = `#${base.toString(16).padStart(6, '0')}`;
  g.fillRect(0, 0, 128, 64);
  // Dimples.
  g.fillStyle = 'rgba(0,0,0,0.09)';
  for (let y = 4; y < 64; y += 6) for (let x = (y / 6) % 2 ? 3 : 0; x < 128; x += 6) {
    g.beginPath();
    g.arc(x, y, 1.6, 0, Math.PI * 2);
    g.fill();
  }
  if (accent !== base) {
    g.fillStyle = `#${accent.toString(16).padStart(6, '0')}`;
    g.fillRect(0, 26, 128, 12);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** One course of clay roof tile: barrels side by side, open at the lip, over a flat bed. */
function tileGeometry(w: number, h: number, d: number): THREE.BufferGeometry {
  const seg = TILE_BARRELS * 6;
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const rise = 0.075;
  const top = (i: number): [number, number, number, number] => {
    const u = (i / seg) * TILE_BARRELS;
    const f = u - Math.floor(Math.min(u, TILE_BARRELS - 1e-6));
    const y = -h * 0.1 + Math.sin(f * Math.PI) * rise + h * 0.5;
    const slope = Math.cos(f * Math.PI) * rise * Math.PI * (TILE_BARRELS / w);
    const l = Math.hypot(slope, 1);
    return [-w / 2 + (i / seg) * w, y, -slope / l, 1 / l];
  };
  for (let i = 0; i < seg; i++) {
    const a = top(i);
    const b = top(i + 1);
    // Each barrel keeps a hard valley: its own normals at both ends.
    const mid = ((i % 6) + 0.5) / 6;
    const s = Math.cos(mid * Math.PI);
    const na = i % 6 === 0 ? [-Math.abs(s) * 0.9, 0.45] : [a[2], a[3]];
    const nb = i % 6 === 5 ? [Math.abs(s) * 0.9, 0.45] : [b[2], b[3]];
    let o = pos.length / 3;
    pos.push(a[0], a[1], -d / 2, a[0], a[1], d / 2, b[0], b[1], -d / 2, b[0], b[1], d / 2);
    nor.push(na[0] as number, na[1] as number, 0, na[0] as number, na[1] as number, 0, nb[0] as number, nb[1] as number, 0, nb[0] as number, nb[1] as number, 0);
    idx.push(o, o + 1, o + 2, o + 2, o + 1, o + 3);
    // The lips, front and back, so a loose tile is not hollow.
    for (const e of [1, -1]) {
      o = pos.length / 3;
      pos.push(a[0], -h / 2, (e * d) / 2, b[0], -h / 2, (e * d) / 2, a[0], a[1], (e * d) / 2, b[0], b[1], (e * d) / 2);
      for (let k = 0; k < 4; k++) nor.push(0, 0, e);
      if (e > 0) idx.push(o, o + 1, o + 2, o + 2, o + 1, o + 3);
      else idx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
    }
  }
  const o = pos.length / 3;
  pos.push(-w / 2, -h / 2, -d / 2, w / 2, -h / 2, -d / 2, -w / 2, -h / 2, d / 2, w / 2, -h / 2, d / 2);
  for (let k = 0; k < 4; k++) nor.push(0, -1, 0);
  idx.push(o, o + 1, o + 2, o + 2, o + 1, o + 3);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/** A hedge the size of its box, but grown: lumpy sides, a ragged top. */
function hedgeGeometry(w: number, h: number, d: number): THREE.BufferGeometry {
  const at = (l: number): number => Math.max(2, Math.round(l / 0.32));
  const g = new THREE.BoxGeometry(w, h, d, at(w), at(h), at(d));
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const k = noise2(x * 1.3 + z * 1.7 + 30, y * 1.6 + z * 0.9 + 30) - 0.35;
    const fine = noise2(x * 4.1 + z * 3.3 + 9, y * 4.4 + 9) - 0.5;
    const ky = (y / h + 0.5) * (y / h + 0.5);
    // In and out from the middle line, so the faces stay joined at the corners.
    const out = (l: number, half: number): number => l + Math.sign(l) * (Math.abs(l) / half) ** 4 * (k * 0.34 + fine * 0.16 - ky * 0.12);
    p.setXYZ(i, out(x, w / 2), y + ky * (k * 0.5 + fine * 0.2), out(z, d / 2));
    n.setXYZ(i, n.getX(i), n.getY(i) + 0.25, n.getZ(i));
  }
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  g.dispose();
  return flat;
}

export class GolfRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  world: World;
  private env!: Env;
  readonly fx = new Fx();
  private houseGroup = new THREE.Group();
  private inst: Array<Inst | null> = [];
  private models: Array<THREE.Mesh | null> = [];
  private breaks!: Breaks;
  private baseColor: number[] = [];
  private flashes = new Map<number, number>();
  private finalDone = new Set<number>();
  /** The shade inside the house, shared by every house material (surface.ts). */
  private readonly shade: InteriorShade = interiorShade();
  /** The range flag: shows the wind. */
  private flag: { group: THREE.Group; cloth: THREE.Mesh; base: Float32Array } | null = null;
  private ballMeshes: THREE.Mesh[] = [];
  private ballMats = new Map<BallId, THREE.MeshStandardMaterial>();
  private readonly ballGeo = new THREE.SphereGeometry(1, 20, 14);
  private teeBalls: THREE.Mesh[] = [];
  private guideDots: THREE.InstancedMesh;
  /** The previous shot's flight, shown faintly while aiming the next one. */
  private lastPath: THREE.InstancedMesh;
  private pathPts: number[] = [];
  private pathPhase: ViewState['phase'] = 'aim';
  private pathTick = 0;
  private landing: THREE.Mesh;
  private seamGlint: THREE.Mesh;
  private golfers: Array<{ body: THREE.Group; swing: THREE.Group; t: number; firing: boolean; delay: number }> = [];
  private birds: Array<{ g: THREE.Group; fled: boolean; vx: number; vy: number; vz: number; t: number }> = [];
  private squirrel: { g: THREE.Group; fled: boolean; t: number; home: THREE.Vector3; tree: THREE.Vector3 } | null = null;
  /** The cracks a golf hole is played on, and the bricks of each wall that was leaning when last drawn. */
  private cracks: Cracks | null = null;
  private signs: Signs | null = null;
  private leant = new Set<number>();
  private cat: { g: THREE.Group; fled: boolean; t: number } | null = null;
  private pins: THREE.Mesh[] = [];
  private weak: number[] = [];
  private targetMark: THREE.Group;
  private hitMark: THREE.Group;
  private reveals: Array<{ mesh: THREE.Mesh; t: number; x: number; y: number; z: number; r: number }> = [];
  private weakGlow = 0;
  /** Inspection colour per part (-1: its own colour). */
  private inspectHex: Int32Array = new Int32Array(0);
  private inspectKey = -1;
  /** 1 while the inspection colours are on the house (surface.ts). */
  private readonly drawing = { value: 0 };
  private sun: THREE.DirectionalLight;
  private range: Range | null = null;
  /** What the range on screen was laid out for: a retry keeps it. */
  private rangeKey = '';
  private readonly mood: Mood;
  private readonly governor: Governor;
  private readonly fullRatio: number;
  private readonly env3: THREE.WebGLRenderTarget;
  private time = 0;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camFov = 50;
  private camInit = false;
  private wideT = 0;
  private lastFocus = new THREE.Vector3();
  private dynamite: ViewState['dynamite'] = null;
  reducedMotion = false;
  /** A brief zoom on a hit (degrees of field of view), easing back out. */
  private kick = 0;
  lowPower: boolean;
  width = 1;
  height = 1;

  constructor(canvas: HTMLCanvasElement, world: World, opts: { lowPower: boolean; reducedMotion: boolean; mood: MoodId }) {
    this.world = world;
    this.lowPower = opts.lowPower;
    this.reducedMotion = opts.reducedMotion;
    const mood = (this.mood = MOODS[opts.mood]);
    // A device that could not keep up starts where it was held to, and without the smoothed edges.
    const held = heldRatio();
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: held === Infinity, powerPreference: 'high-performance' });
    this.fullRatio = Math.min(window.devicePixelRatio || 1, opts.lowPower ? 1.5 : 2);
    const ratio = Math.min(this.fullRatio, held);
    this.renderer.setPixelRatio(ratio);
    this.governor = new Governor(ratio);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = mood.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 1600);
    this.env3 = skyReflections(this.renderer, mood);
    this.scene.fog = new THREE.Fog(mood.haze, mood.near, mood.far);

    const hemi = new THREE.HemisphereLight(mood.fillSky, mood.fillGround, mood.fillK);
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight(mood.sun, mood.sunK);
    this.sun.position.set(...mood.sunAt);
    this.sun.target.position.set(...SHADOW.at);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -SHADOW.half;
    sc.right = sc.top = SHADOW.half;
    sc.near = 2;
    sc.far = 80;
    this.sun.shadow.mapSize.set(opts.lowPower ? 1024 : 2048, opts.lowPower ? 1024 : 2048);
    this.sun.shadow.bias = -0.0008;
    this.sun.shadow.normalBias = 0.045;
    this.scene.add(this.sun, this.sun.target);

    this.scene.add(this.fx.group);
    this.fx.quality = opts.lowPower ? 0.6 : 1;
    const sunTone = new THREE.Color(mood.sun).multiplyScalar(0.42 * mood.sunK);
    this.fx.light(this.sun.position.clone().normalize(), sunTone, new THREE.Color(mood.fillSky).lerp(new THREE.Color(mood.fillGround), 0.4).multiplyScalar(0.62 * mood.fillK));
    this.shade.uInLamp.value.set(0xffb45e).multiplyScalar(mood.lamps * 1.15);

    // Aim guide.
    this.guideDots = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }), 80);
    this.guideDots.count = 0;
    this.guideDots.frustumCulled = false;
    this.guideDots.renderOrder = 5;
    this.scene.add(this.guideDots);
    this.lastPath = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshBasicMaterial({ color: 0xf2b705, transparent: true, opacity: 0.55, depthWrite: false }), 400);
    this.lastPath.count = 0;
    this.lastPath.frustumCulled = false;
    this.scene.add(this.lastPath);
    this.landing = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.025, 6, 28), new THREE.MeshBasicMaterial({ color: 0xf2b705, depthTest: false, transparent: true }));
    this.landing.renderOrder = 6;
    this.landing.visible = false;
    this.scene.add(this.landing);
    this.seamGlint = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, opacity: 0.95 }));
    this.seamGlint.renderOrder = 6;
    this.seamGlint.visible = false;
    this.scene.add(this.seamGlint);

    for (const id of Object.keys(BALLS) as BallId[]) {
      const d = BALLS[id];
      this.ballMats.set(id, new THREE.MeshStandardMaterial({ map: ballTexture(d.color, d.accent), roughness: id === 'heavy' ? 0.35 : 0.45, metalness: id === 'heavy' ? 0.6 : 0 }));
    }
    const ballGeo = this.ballGeo;
    for (let i = 0; i < 18; i++) {
      const m = new THREE.Mesh(ballGeo, this.ballMats.get('standard'));
      m.castShadow = true;
      m.visible = false;
      this.ballMeshes.push(m);
      this.scene.add(m);
    }
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(ballGeo, this.ballMats.get('standard'));
      m.castShadow = true;
      this.teeBalls.push(m);
      this.scene.add(m);
    }
    const shirts = [0x4f8f8a, 0xd9452b, 0x3f74b8];
    for (let i = 0; i < 3; i++) {
      // The first is the pro: straw hat, faded shirt, seen better days.
      const g = buildGolfer(shirts[i] as number, i === 0);
      this.scene.add(g.body);
      this.golfers.push({ ...g, t: 0, firing: false, delay: 0 });
    }
    const pinGeo = new THREE.ConeGeometry(0.22, 0.5, 4);
    pinGeo.rotateX(Math.PI);
    // The aim mark: a ring with a dark rim, always on top, facing the camera.
    this.targetMark = new THREE.Group();
    const markRim = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.24, 32), new THREE.MeshBasicMaterial({ color: 0x221b14, depthTest: false, transparent: true, opacity: 0.8 }));
    const markRing = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.22, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true }));
    const markDot = new THREE.Mesh(new THREE.CircleGeometry(0.035, 16), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true }));
    for (const [m, o] of [[markRim, 8], [markRing, 9], [markDot, 9]] as Array<[THREE.Mesh, number]>) {
      m.renderOrder = o;
      this.targetMark.add(m);
    }
    this.targetMark.visible = false;
    this.scene.add(this.targetMark);
    // Where the ball first meets something, while inspecting: an ink dot with a white rim.
    this.hitMark = new THREE.Group();
    const hitRim = new THREE.Mesh(new THREE.CircleGeometry(0.085, 20), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true }));
    const hitDot = new THREE.Mesh(new THREE.CircleGeometry(0.06, 20), new THREE.MeshBasicMaterial({ color: 0x231d17, depthTest: false, transparent: true }));
    hitRim.renderOrder = 10;
    hitDot.renderOrder = 11;
    this.hitMark.add(hitRim, hitDot);
    this.hitMark.visible = false;
    this.scene.add(this.hitMark);
    for (let i = 0; i < 6; i++) {
      const p = new THREE.Mesh(pinGeo, new THREE.MeshStandardMaterial({ color: 0xf2b705, emissive: 0x6b4f00, roughness: 0.5 }));
      p.visible = false;
      this.pins.push(p);
      this.scene.add(p);
    }
    this.load(world);
  }

  /** Builds (or rebuilds after a restart) everything that depends on the level. */
  load(world: World): void {
    this.world = world;
    if (this.env) this.scene.remove(this.env.group);
    this.scene.remove(this.houseGroup);
    this.houseGroup.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        (o as THREE.Mesh).geometry.dispose();
      }
    });
    this.houseGroup = new THREE.Group();
    this.env = buildEnv(world.info);
    // The setting: a worn-out driving range in West Texas, late in the day.
    const key = `${world.info.W}|${world.info.D}|${world.info.tee.x}|${world.info.tee.z}`;
    if (!this.range || key !== this.rangeKey) {
      this.range?.group.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        for (const x of [m.material ?? []].flat()) x.dispose();
      });
      if (this.range) this.scene.remove(this.range.group);
      this.range = buildRange(world.info, this.mood, this.lowPower);
      this.rangeKey = key;
      this.reflectSky(this.range.group);
      this.scene.add(this.range.group);
    }
    this.scene.add(this.env.group, this.houseGroup);
    this.fx.clear();
    this.flashes.clear();
    this.finalDone.clear();
    const box = world.info.interior;
    this.shade.uInMin.value.set(box.minX, box.minY, box.minZ);
    this.shade.uInMax.value.set(box.maxX, world.info.wallTop, box.maxZ);
    this.buildFlag();
    this.inspectHex = new Int32Array(world.parts.length).fill(-1);
    this.inspectKey = -1;
    this.drawing.value = 0;
    this.pathPts = [];
    this.lastPath.count = 0;
    this.camInit = false;
    this.buildHouse();
    this.cracks = world.info.faults.length ? new Cracks(world) : null;
    if (this.cracks) this.houseGroup.add(this.cracks.mesh);
    // Walls that hold each other up are what makes a house a golf hole (sim/panels.ts).
    this.signs = world.panels.length ? new Signs(world) : null;
    if (this.signs) this.houseGroup.add(this.signs.group);
    this.leant.clear();
    this.buildCritters();
    // A restored house: hide what is gone, darken and loosen what is damaged. Rubble is placed by update().
    for (const p of world.parts) {
      if (p.state === PartState.Gone) {
        this.hide(p);
        this.finalDone.add(p.id);
      } else if (p.state === PartState.Intact && Number.isFinite(p.hp0) && p.hp < p.hp0) {
        this.setTint(p);
        this.loosen(p);
      }
    }
  }

  /** Metal and glass under `root` see the sky. */
  reflectSky(root: THREE.Object3D): void {
    reflect(root, this.env3.texture, 0.9);
  }

  /** A damaged part sits a little crooked in its course: cracking before it breaks. */
  private loosen(p: Part): void {
    const i = this.inst[p.id];
    if (!i || p.rot !== 0 || !Number.isFinite(p.hp0)) return;
    const dmg = Math.max(0, Math.min(1, 1 - p.hp / p.hp0));
    // Deterministic per part, so a restored house looks the same as it did.
    const sign = p.id % 2 ? 1 : -1;
    const tilt = dmg * 0.07 * sign;
    tmpQ.setFromAxisAngle(tmpV.set(p.wall === 'left' || p.wall === 'right' ? 1 : 0, 0, p.wall === 'left' || p.wall === 'right' ? 0 : 1), tilt);
    const nx = p.wall === 'left' ? 1 : p.wall === 'right' ? -1 : 0;
    const nz = p.wall === 'front' ? -1 : p.wall === 'back' ? 1 : 0;
    tmpM.compose(tmpV.set(p.x + nx * dmg * 0.025, p.y - dmg * 0.012, p.z + nz * dmg * 0.025), tmpQ, tmpS.set(1, 1, 1));
    i.mesh.setMatrixAt(i.index, tmpM);
    i.mesh.instanceMatrix.needsUpdate = true;
  }

  /** A wall that has lost its hold leans out, further and further, until the sim lets it go. */
  private leanWalls(): void {
    const w = this.world;
    if (!w.leaning.size && !this.leant.size) return;
    for (const id of w.leaning.keys()) {
      const panel = w.panels[id];
      if (!panel) continue;
      this.leant.add(id);
      const a = w.leanOf(id);
      const [nx, nz] = w.fallsToward(panel);
      // Out about the foot of the wall: around x for the front and back, around z for the sides.
      tmpQ.setFromAxisAngle(tmpV.set(nz, 0, -nx), a);
      for (const pid of panel.parts) {
        const p = w.parts[pid] as Part;
        const i = this.inst[pid];
        if (!i || p.state !== PartState.Intact) continue;
        const h = Math.max(0, p.y - panel.base);
        tmpM.compose(tmpV.set(p.x + nx * a * h, p.y, p.z + nz * a * h), tmpQ, tmpS.set(1, 1, 1));
        i.mesh.setMatrixAt(i.index, tmpM);
        i.mesh.instanceMatrix.needsUpdate = true;
      }
    }
    for (const id of this.leant) if (!w.leaning.has(id)) this.leant.delete(id);
  }

  private buildHouse(): void {
    const parts = this.world.parts;
    this.inst = new Array(parts.length).fill(null);
    this.models = new Array(parts.length).fill(null);
    // The hedge is juniper gone dusty, not a lawn nobody could water out here.
    this.baseColor = parts.map((p) => (p.kind === 'hedge' ? 0x6f7d45 : p.color));
    const solid = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0 });
    // Brick, tile, timber and plaster detail is worked out in the shader from each instance's own box,
    // and everything inside the rooms is shaded darker than the facade.
    patchSurface(solid, this.drawing, this.shade);
    loadFracture();
    this.breaks = new Breaks(parts);
    const shadow = surfaceShadow();
    const glass = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.06, metalness: 0.35, transparent: true, opacity: 0.4 });
    const modelMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 });
    patchInterior(modelMat, this.shade);
    const groups = new Map<string, Part[]>();
    for (const p of parts) {
      if (p.kind === 'foliage' || p.kind === 'trunk' || p.kind === 'branch') continue;
      if (p.model) {
        const g = buildModel(p.model, p.hx * 2, p.hy * 2, p.hz * 2, this.world.info.palette.door);
        if (g) {
          const mesh = new THREE.Mesh(g, modelMat);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          mesh.position.set(p.x, p.y, p.z);
          this.houseGroup.add(mesh);
          this.models[p.id] = mesh;
          continue;
        }
      }
      const cls = p.kind === 'glass' ? 'g' : 's';
      const k = `${cls}|${p.hx.toFixed(3)}|${p.hy.toFixed(3)}|${p.hz.toFixed(3)}|${SHELL_KINDS.has(p.kind) ? through(p) : ''}`;
      let list = groups.get(k);
      if (!list) groups.set(k, (list = []));
      list.push(p);
    }
    for (const [k, list] of groups) {
      const [cls] = k.split('|');
      const p0 = list[0] as Part;
      const shell = SHELL_KINDS.has(p0.kind);
      const gap = shell ? 0.012 : p0.kind === 'tile' ? 0.004 : 0;
      // Roof sections stand 2 cm apart, so that each can fall on its own: drawn up to one another.
      const w = Math.max(0.01, p0.hx * 2 - gap + (p0.kind === 'deck' && p0.rot !== 0 ? 0.022 : 0));
      const h = Math.max(0.01, p0.hy * 2 - gap);
      const d = Math.max(0.01, p0.hz * 2 - gap);
      const bevel = Math.min(0.035, Math.min(w, h, d) * 0.22);
      const geo =
        p0.kind === 'tile' ? tileGeometry(w, h, d) : p0.kind === 'hedge' ? hedgeGeometry(w, h, d) : shell ? wallBox(w, h, d, bevel, through(p0), gap / 2 + 0.008) : p0.kind === 'column' ? chamferBox(w, h, d, bevel) : new THREE.BoxGeometry(w, h, d);
      const mat = cls === 's' ? solid : glass;
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      mesh.castShadow = cls === 's';
      mesh.receiveShadow = cls === 's';
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (cls === 's') {
        geo.setAttribute('aSurf', surfaceAttribute(list));
        geo.setAttribute('aBreak', new THREE.InstancedBufferAttribute(new Float32Array(list.length), 1).setUsage(THREE.DynamicDrawUsage));
        mesh.customDepthMaterial = shadow;
      }
      list.forEach((p, i) => {
        tmpQ.setFromAxisAngle(X_AXIS, p.rot);
        tmpM.compose(tmpV.set(p.x, p.y, p.z), tmpQ, tmpS.set(1, 1, 1));
        mesh.setMatrixAt(i, tmpM);
        mesh.setColorAt(i, tmpC.setHex(p.kind === 'glass' ? 0xcbe9f5 : (this.baseColor[p.id] as number)));
        this.inst[p.id] = { mesh, index: i };
      });
      mesh.computeBoundingSphere();
      this.houseGroup.add(mesh);
    }
    this.reflectSky(this.houseGroup);
  }

  private buildCritters(): void {
    for (const b of this.birds) this.scene.remove(b.g);
    this.birds = [];
    const info = this.world.info;
    const colors = [0x4a5a72, 0xd9452b, 0x6e4a2e, 0x3f74b8];
    info.perches.forEach((p, i) => {
      if (i % 2 === 1 && this.lowPower) return;
      const g = buildBird(colors[i % colors.length] as number);
      g.position.set(p.x, p.y, p.z + (i % 2 ? 0.05 : -0.05));
      g.rotation.y = i % 2 ? Math.PI * 0.4 : -Math.PI * 0.6;
      this.scene.add(g);
      this.birds.push({ g, fled: false, vx: 0, vy: 0, vz: 0, t: i * 0.7 });
    });
    if (this.squirrel) this.scene.remove(this.squirrel.g);
    this.squirrel = null;
    const tree = info.trees[0];
    if (tree) {
      const g = buildSquirrel();
      const home = new THREE.Vector3(tree.x + 1.6, 0, tree.z + 1.4);
      g.position.copy(home);
      g.rotation.y = 0.8;
      this.scene.add(g);
      this.squirrel = { g, fled: false, t: 0, home, tree: new THREE.Vector3(tree.x, 0, tree.z) };
    }
    if (this.cat) this.scene.remove(this.cat.g);
    this.cat = null;
    const g = buildCat();
    g.position.set(info.doorX + 0.9, 0.6, 1.2);
    g.rotation.y = -0.6;
    this.scene.add(g);
    this.cat = { g, fled: false, t: 0 };
  }

  resize(w: number, h: number): void {
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.applyInset();
  }

  /** Screen width (CSS px) covered by a HUD column on the left: the view is centred on what is left. */
  private insetLeft = 0;

  setInsetLeft(px: number): void {
    const v = Math.max(0, Math.round(px));
    if (v === this.insetLeft) return;
    this.insetLeft = v;
    this.applyInset();
  }

  private applyInset(): void {
    // Sliding the view window left moves the picture right, by half the column.
    if (this.insetLeft > 0) this.camera.setViewOffset(this.width, this.height, -this.insetLeft / 2, 0, this.width, this.height);
    else this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();
  }

  /** The world ray through a screen point (CSS px), for picking what the thumb is on. */
  ray(sx: number, sy: number): { ox: number; oy: number; oz: number; dx: number; dy: number; dz: number } {
    const o = this.camera.position;
    tmpV.set((sx / this.width) * 2 - 1, -(sy / this.height) * 2 + 1, 0.5).unproject(this.camera).sub(o).normalize();
    return { ox: o.x, oy: o.y, oz: o.z, dx: tmpV.x, dy: tmpV.y, dz: tmpV.z };
  }

  /** A found special ball pops out of its brick, spins, and shrinks away into the bag. */
  /** A roof section hits the ground: a wide burst of dust along it and a ring of it rolling out. */
  sectionLanded(x: number, y: number, z: number): void {
    const gy = Math.max(0.15, y);
    for (let k = -1; k <= 1; k++) this.fx.puff(x + k * 1.1, gy, z + (k % 2) * 0.4, 3, 1.5, 0.35);
    this.fx.burst('dust', x, gy + 0.2, z, 16, 3.2, 0.09);
    this.fx.burst('tile', x, gy + 0.2, z, 10, 2.6, 0.08);
    this.fx.ring(x, 0.08, z, 0, 1, 0, 2.6, 0xe9d3a8, 0.6);
    this.fx.shake = Math.min(1, this.fx.shake + 0.22);
  }

  revealBall(x: number, y: number, z: number, id: BallId): void {
    const mesh = new THREE.Mesh(this.ballGeo, this.ballMats.get(id));
    mesh.position.set(x, y, z);
    mesh.scale.setScalar(0.01);
    this.scene.add(mesh);
    this.reveals.push({ mesh, t: 0, x, y, z, r: BALLS[id].radius * 4 });
    this.fx.ring(x, y, z + 0.2, 0, 0, 1, 1.1, 0xf2b705, 0.7);
    this.fx.ring(x, y, z + 0.2, 0, 0, 1, 0.6, 0xffffff, 0.5);
    this.fx.burst('dust', x, y, z + 0.2, 12, 3, 0.06);
  }

  /** Screen position (CSS px) of a world point; null if behind the camera. */
  project(x: number, y: number, z: number): { x: number; y: number } | null {
    tmpV.set(x, y, z).project(this.camera);
    if (tmpV.z > 1) return null;
    return { x: ((tmpV.x + 1) / 2) * this.width, y: ((1 - tmpV.y) / 2) * this.height };
  }

  // ---------------------------------------------------------------- events

  ingest(events: SimEvent[]): void {
    const P = this.world.parts;
    for (const e of events) {
      switch (e.t) {
        case 'launch':
          this.fleeAll();
          break;
        case 'hit': {
          const p = P[e.part] as Part;
          if (!e.broke && p.state === PartState.Intact) {
            this.flashes.set(p.id, 0.14);
            this.setTint(p);
            this.loosen(p);
          }
          const m = MATERIALS[p.mat];
          this.fx.burst(m.debris, e.x, e.y, e.z, e.broke ? 3 : 4, 2.2, 0.045);
          if (e.speed > 6) this.fx.ring(e.x, e.y, e.z, 0, 0, 1, 0.45, e.seam >= 0 ? 0xffffff : 0xf2b705, 0.35);
          break;
        }
        case 'seam': {
          const a = P[e.a] as Part;
          const b = P[e.b] as Part;
          const horizontal = Math.abs(a.y - b.y) > 0.05;
          const along: 'x' | 'z' = a.wall === 'left' || a.wall === 'right' ? 'z' : 'x';
          const jy = horizontal ? (a.y + b.y) / 2 : e.y;
          this.fx.seamFlash(horizontal ? e.x : (a.x + b.x) / 2 || e.x, jy, e.z, horizontal, along, horizontal ? 1.3 : 0.6);
          this.fx.ring(e.x, e.y, e.z, 0, 0, 1, 0.8, 0xffffff, 0.6);
          break;
        }
        case 'break': {
          const p = P[e.part] as Part;
          this.hide(p);
          const m = MATERIALS[p.mat];
          const size = Math.cbrt(p.hx * p.hy * p.hz * 8);
          const n = Math.min(26, 6 + Math.round(size * 18));
          const tint = this.baseColor[p.id];
          this.fx.burst(m.debris, e.x, e.y, e.z, p.kind === 'glass' ? 22 : n, p.kind === 'glass' ? 3.4 : 2.6, p.kind === 'glass' ? 0.07 : Math.min(0.14, size * 0.35), undefined, tint);
          if (m.debris === 'brick' || m.debris === 'dust' || m.debris === 'tile') this.fx.puff(e.x, e.y, e.z, 2, 0.5 + size * 0.5, 0.5);
          if (e.cause === 'overload') this.fx.shake = Math.max(this.fx.shake, 0.2);
          if (p.kind === 'deck' || p.kind === 'floor') {
            // A roof section or floor splinters along its length, in a cloud of dust.
            for (let k = -1; k <= 1; k++) {
              const ox = k * p.hx * 0.7;
              this.fx.burst('wood', e.x + ox, e.y, e.z, 10, 3, 0.12, undefined, tint);
              this.fx.puff(e.x + ox, Math.max(0.3, e.y - 0.3), e.z, 2, 1.2, 0.5);
            }
            this.fx.shake = Math.max(this.fx.shake, 0.25);
          }
          break;
        }
        case 'knock':
          this.fx.ring(e.x, e.y, e.z, 0, 1, 0, 0.5, 0xf2b705, 0.4);
          break;
        case 'land': {
          const p = P[e.part] as Part;
          if (e.speed > 3 && (p.kind === 'brick' || p.kind === 'deck' || p.kind === 'floor' || p.kind === 'partition' || p.kind === 'tile')) {
            this.fx.puff(e.x, Math.max(0.1, e.y), e.z, p.kind === 'deck' || p.kind === 'floor' ? 5 : 1, p.kind === 'deck' || p.kind === 'floor' ? 1.6 : 0.6, 0.4);
          }
          break;
        }
        case 'collapse':
          this.fx.shake = Math.min(1, this.fx.shake + 0.25 + Math.min(0.6, e.count / 120));
          this.fx.puff(e.x, Math.max(0.5, e.y * 0.5), e.z, Math.min(10, 3 + Math.floor(e.count / 15)), 1.6 + Math.min(2, e.count / 60), 0.7);
          if (e.count > 40 || e.roof) this.wideT = 1.8;
          this.env.shakeTree(e.x, e.z, 0.6);
          break;
        case 'blast':
          // A stick of dynamite, or a placed blast, has its own (render/dynamite.ts).
          if (e.stick !== undefined || e.placed) break;
          this.fx.puff(e.x, e.y, e.z, 9, 1.8, 1.4);
          this.fx.burst('dust', e.x, e.y, e.z, 30, 7, 0.1);
          this.fx.ring(e.x, e.y, e.z, 0, 0, 1, e.r * 1.2, 0xff8a50, 0.5);
          this.fx.shake = Math.min(1, this.fx.shake + 0.6);
          break;
        case 'leaves':
          this.env.shakeTree(e.x, e.z, 1);
          this.fx.burst('leaf', e.x, e.y, e.z, 10, 1.8, 0.07);
          break;
        case 'ground':
          if (e.speed > 6) this.fx.puff(e.x, 0.05, e.z, 1, 0.25, 0.3);
          break;
        case 'fault':
          this.fx.puff(e.x, e.y, e.z, 3, 0.7, 0.6);
          this.fx.shake = Math.max(this.fx.shake, 0.3);
          break;
        case 'lean':
          this.fx.puff(e.x, Math.max(0.3, e.y - 1), e.z, 2, 0.9, 0.5);
          break;
        case 'topple':
          this.fx.shake = Math.min(1, this.fx.shake + 0.3 + Math.min(0.4, e.count / 200));
          if (e.count > 40) this.wideT = Math.max(this.wideT, 1.4);
          break;
        case 'creak':
          this.flashes.set(e.part, 0.25);
          break;
      }
    }
  }

  private setTint(p: Part): void {
    const i = this.inst[p.id];
    if (!i) return;
    const base = this.baseColor[p.id] as number;
    const inspected = this.inspectHex[p.id] ?? -1;
    if (inspected >= 0) tmpC.setHex(inspected);
    else tmpC.setHex(p.kind === 'glass' ? 0xcbe9f5 : base);
    if (Number.isFinite(p.hp0) && p.hp < p.hp0) tmpC.multiplyScalar(0.62 + 0.38 * Math.max(0, p.hp / p.hp0));
    const f = this.flashes.get(p.id);
    if (f && f > 0) tmpC.lerp(WHITE_HOT, Math.min(1, f * 5));
    // Strong enough to read on orange brick: it has to say "here" at a glance.
    if (this.weakGlow > 0 && this.weak.includes(p.id)) tmpC.lerp(WEAK, this.weakGlow * (0.68 + 0.27 * Math.sin(this.time * 3.6)));
    i.mesh.setColorAt(i.index, tmpC);
    if (i.mesh.instanceColor) i.mesh.instanceColor.needsUpdate = true;
  }

  /** Works out every part's inspection colour (or clears them) and repaints the house. */
  private paintInspection(ins: Inspection | null): void {
    const P = this.world.parts;
    const hex = this.inspectHex;
    hex.fill(-1);
    this.drawing.value = ins ? 1 : 0;
    if (ins) {
      const w = this.world;
      const roofHeat = new Map<number, number>();
      for (const r of w.roofMargins()) roofHeat.set(r.part, 1 - r.margin);
      for (const p of P) {
        if (p.state !== PartState.Intact || !p.house) continue;
        let heat = -1;
        if (ins.press) heat = (ins.press[p.id] as number) || -1;
        else if (p.capacity < 1e8) heat = (w.load[p.id] as number) / p.capacity;
        else if (roofHeat.has(p.id)) heat = roofHeat.get(p.id) as number;
        else if (p.kind === 'tile') heat = roofHeat.get(p.groups[0]?.[0] ?? -1) ?? -1;
        hex[p.id] = heat >= 0 ? loadColor(heat, tmpC).getHex() : INSPECT_PLAIN;
      }
      for (const id of ins.chained) hex[id] = INSPECT_CHAIN;
      for (const id of ins.sure) hex[id] = INSPECT_RESTS;
      for (const id of ins.patch) hex[id] = INSPECT_PATCH;
    }
    for (const p of P) if (p.state === PartState.Intact) this.setTint(p);
  }

  private hide(p: Part): void {
    const i = this.inst[p.id];
    if (i) {
      tmpM.makeScale(0, 0, 0);
      i.mesh.setMatrixAt(i.index, tmpM);
      i.mesh.instanceMatrix.needsUpdate = true;
    }
    const m = this.models[p.id];
    if (m) m.visible = false;
  }

  /** A piece has lost a neighbour, or come away from the rest: the faces it was held by are torn. */
  private readonly showBreak = (id: number): void => {
    const i = this.inst[id];
    const a = i?.mesh.geometry.getAttribute('aBreak') as THREE.InstancedBufferAttribute | undefined;
    if (!i || !a) return;
    a.setX(i.index, this.breaks.faces[id] as number);
    a.needsUpdate = true;
  };

  private fleeAll(): void {
    for (const b of this.birds) {
      if (b.fled) continue;
      b.fled = true;
      b.t = 0;
      const a = Math.random() * Math.PI * 2;
      b.vx = Math.cos(a) * 3;
      b.vz = -2 - Math.random() * 2;
      b.vy = 2.5 + Math.random();
    }
    if (this.squirrel) this.squirrel.fled = true;
    if (this.cat) this.cat.fled = true;
  }

  // ---------------------------------------------------------------- update

  update(dt: number, view: ViewState): void {
    dt = Math.max(0, Math.min(0.1, dt));
    this.time += dt;
    const w = this.world;
    const P = w.parts;
    this.env.update(dt, this.time);
    this.range?.update(dt, this.time);

    this.breaks.update(this.showBreak);

    // Falling and settling pieces follow their debris bodies.
    for (const d of w.debris) {
      if (d.asleep && this.finalDone.has(d.part)) continue;
      const p = P[d.part] as Part;
      if (p.state === PartState.Gone) {
        this.finalDone.add(d.part);
        continue;
      }
      tmpQ.set(d.qx, d.qy, d.qz, d.qw);
      const i = this.inst[d.part];
      if (i) {
        tmpM.compose(tmpV.set(d.x, d.y, d.z), tmpQ, tmpS.set(1, 1, 1));
        i.mesh.setMatrixAt(i.index, tmpM);
        i.mesh.instanceMatrix.needsUpdate = true;
      }
      const m = this.models[d.part];
      if (m) {
        m.position.set(d.x, d.y, d.z);
        m.quaternion.copy(tmpQ);
      }
      if (d.asleep) this.finalDone.add(d.part);
      else this.finalDone.delete(d.part);
    }

    this.leanWalls();
    this.cracks?.update();
    this.signs?.update();

    for (const [id, t] of this.flashes) {
      const nt = t - dt;
      if (nt <= 0) this.flashes.delete(id);
      else this.flashes.set(id, nt);
      const p = P[id] as Part;
      if (p.state === PartState.Intact) this.setTint(p);
    }

    const ins = view.inspect ?? null;
    const insKey = ins ? ins.version : -1;
    if (insKey !== this.inspectKey) {
      this.inspectKey = insKey;
      this.paintInspection(ins);
    }

    // The caddie's spot pulses a warm yellow while aiming, and fades when the shot is away.
    const aimingNow = view.phase === 'aim';
    const nextWeak = view.weak ?? [];
    if (nextWeak.join() !== this.weak.join()) {
      const old = this.weak;
      this.weak = nextWeak.slice();
      for (const id of old) {
        const p = P[id];
        if (p && p.state === PartState.Intact) this.setTint(p);
      }
    }
    this.weakGlow += ((aimingNow && !this.reducedMotion ? 1 : aimingNow ? 0.7 : 0) - this.weakGlow) * Math.min(1, dt * 4);
    if (this.weak.length) {
      for (const id of this.weak) {
        const p = P[id];
        if (p && p.state === PartState.Intact) this.setTint(p);
      }
    }

    // Balls and trails.
    let bi = 0;
    const focus = new THREE.Vector3();
    let fw = 0;
    for (const b of w.balls) {
      if (!b.alive || b.delay > 0 || b.age <= 0) continue;
      const m = this.ballMeshes[bi++];
      if (!m) break;
      m.visible = true;
      m.material = this.ballMats.get(b.def.id) as THREE.Material;
      m.position.set(b.x, b.y, b.z);
      m.scale.setScalar(b.def.radius);
      m.rotation.x += dt * Math.hypot(b.vx, b.vz) * 2;
      // A drive is too fast for dots: it leaves a tracer instead (render/dynamite.ts).
      if (!b.def.plow) this.fx.trailDot(b.x, b.y, b.z, b.def.radius * 0.75);
      const wgt = b.room ? 3 : 1;
      focus.addScaledVector(tmpV.set(b.x, b.y, b.z), wgt);
      fw += wgt;
    }
    // Placed shots: the ball in the air, or the two ends of a cut running apart along the wall.
    for (const g of w.slugs) {
      if (!g.alive) continue;
      const along = (d: number): [number, number, number] => (g.axis === 'x' ? [g.x + d, g.y, g.z - g.inward * 0.25] : [g.x - g.inward * 0.25, g.y, g.z + d]);
      const spin = g.age * 22;
      const at: Array<[number, number, number]> = g.ends.length ? g.ends.filter((e) => e.alive).map((e) => along(e.dir * e.at)) : g.club === 'sweep' ? [-1, 1].map((k) => [g.x + Math.cos(spin) * 0.42 * k, g.y + Math.sin(spin) * 0.42 * k, g.z]) : [[g.x, g.y, g.z]];
      for (const [x, y, z] of at) {
        const m = this.ballMeshes[bi++];
        if (!m) break;
        m.visible = true;
        m.material = this.ballMats.get(CLUB_BALL[g.club]) as THREE.Material;
        m.position.set(x, y, z);
        m.scale.setScalar(g.club === 'sweep' ? 0.17 : 0.2);
        m.rotation.x += dt * 30;
      }
      focus.addScaledVector(tmpV.set(g.x, g.y, g.z), 1);
      fw += 1;
    }
    for (; bi < this.ballMeshes.length; bi++) (this.ballMeshes[bi] as THREE.Mesh).visible = false;
    this.recordPath(dt, view);
    if (fw > 0) {
      focus.multiplyScalar(1 / fw);
      this.lastFocus.copy(focus);
    }

    // The rooms are dark under a roof; as the roof comes down, the daylight gets in.
    this.shade.uInDark.value = 1 - 0.75 * w.roofDown();
    this.updateFlag(dt);

    // Tee: the ball waiting on the tee, and the golfers.
    const spots = golferSpots(w.info, Math.max(1, view.golfers));
    const aiming = view.phase === 'aim' || view.phase === 'intro';
    this.teeBalls.forEach((m, i) => {
      const s = spots[i];
      m.visible = aiming && !!s;
      if (!s) return;
      const def = BALLS[view.ball];
      m.material = this.ballMats.get(view.ball) as THREE.Material;
      m.scale.setScalar(def.radius);
      m.position.set(s.x, def.radius + 0.04, s.z);
    });
    this.golfers.forEach((g, i) => {
      const s = spots[i];
      g.body.visible = !!s && (i === 0 || view.golfers > 1);
      if (!s) return;
      g.body.position.set(s.x, 0, s.z);
      g.body.rotation.y = -view.yaw * DEG;
      for (const part of g.body.children) if (part !== g.swing) part.position.x = -0.82;
      g.swing.position.x = 0.24 - 0.82;
      if (aiming) {
        g.firing = false;
        g.t = 0;
        const back = -0.25 - view.power * 1.75;
        g.swing.rotation.x += (back + Math.sin(this.time * 2.2 + i) * 0.03 - g.swing.rotation.x) * Math.min(1, dt * 10);
      } else {
        if (!g.firing) {
          g.firing = true;
          g.t = -i * 0.22;
        }
        g.t += dt;
        const t = Math.max(0, g.t);
        const target = t < 0.1 ? -0.25 - view.power * 1.75 + (t / 0.1) * (0.25 + view.power * 1.75) : Math.min(2.3, ((t - 0.1) / 0.25) * 2.3);
        g.swing.rotation.x += (target - g.swing.rotation.x) * Math.min(1, dt * 30);
      }
    });

    this.updateGuide(view);
    this.updateCritters(dt);

    // The aim mark, a steady size on screen.
    const at = view.inspect?.at ?? null;
    this.hitMark.visible = !!at && view.phase === 'aim';
    if (at && this.hitMark.visible) {
      this.hitMark.position.set(at.x, at.y, at.z);
      this.hitMark.quaternion.copy(this.camera.quaternion);
      this.hitMark.scale.setScalar(Math.max(1, this.camera.position.distanceTo(this.hitMark.position) / 16));
    }
    const tg = view.target;
    this.targetMark.visible = !!tg && view.phase === 'aim';
    if (tg && this.targetMark.visible) {
      this.targetMark.position.set(tg.x, tg.y, tg.z);
      this.targetMark.quaternion.copy(this.camera.quaternion);
      this.targetMark.scale.setScalar(Math.max(1, this.camera.position.distanceTo(this.targetMark.position) / 16));
    }

    // Found balls: up out of the brick, a beat in the air, then away.
    for (let i = this.reveals.length - 1; i >= 0; i--) {
      const r = this.reveals[i] as (typeof this.reveals)[number];
      r.t += dt;
      const up = Math.min(1, r.t / 0.45);
      const ease = 1 - (1 - up) * (1 - up);
      const shrink = r.t > 2.2 ? Math.max(0, 1 - (r.t - 2.2) / 0.4) : 1;
      r.mesh.position.set(r.x, r.y + ease * 1.2 + Math.sin(r.t * 4) * 0.06, r.z + 0.4 + ease * 2.2);
      r.mesh.scale.setScalar(r.r * Math.min(1, r.t / 0.2) * shrink);
      r.mesh.rotation.y += dt * 5;
      if (r.t > 2.6) {
        this.scene.remove(r.mesh);
        this.reveals.splice(i, 1);
      }
    }

    // Objective pins.
    this.pins.forEach((pin, i) => {
      const id = view.pins[i];
      const p = id === undefined ? undefined : P[id];
      pin.visible = !!p && p.state === PartState.Intact && aiming;
      if (p && pin.visible) {
        pin.position.set(p.x, p.y + p.hy + 0.55 + Math.sin(this.time * 3 + i) * 0.08, p.z + 0.1);
        pin.rotation.y = this.time * 1.5;
      }
    });

    this.fx.update(dt);
    if (this.wideT > 0) this.wideT -= dt;
    this.updateCamera(dt, view, fw > 0 ? focus : null);
  }

  private recordPath(dt: number, view: ViewState): void {
    if (view.dynamite) return;
    if (view.phase === 'flight' && this.pathPhase !== 'flight') {
      this.pathPts = [];
      this.lastPath.count = 0;
    }
    this.pathPhase = view.phase;
    if (view.phase === 'flight') {
      this.pathTick += dt;
      if (this.pathTick < 0.03) return;
      this.pathTick = 0;
      for (const b of this.world.balls) {
        if (!b.alive || b.age <= 0 || this.pathPts.length >= 1200) continue;
        this.pathPts.push(b.x, b.y, b.z);
      }
      return;
    }
    const show = view.phase === 'aim' && this.pathPts.length > 0;
    if (!show) {
      this.lastPath.count = 0;
      return;
    }
    if (this.lastPath.count) return;
    const n = Math.min(400, this.pathPts.length / 3);
    for (let i = 0; i < n; i++) {
      tmpM.makeScale(0.03, 0.03, 0.03);
      tmpM.setPosition(this.pathPts[i * 3] as number, this.pathPts[i * 3 + 1] as number, this.pathPts[i * 3 + 2] as number);
      this.lastPath.setMatrixAt(i, tmpM);
    }
    this.lastPath.count = n;
    this.lastPath.instanceMatrix.needsUpdate = true;
  }

  private updateGuide(view: ViewState): void {
    const pred = view.prediction;
    const show = view.phase === 'aim' && !!pred;
    this.landing.visible = false;
    this.seamGlint.visible = false;
    if (!show || !pred) {
      this.guideDots.count = 0;
      return;
    }
    const pts = pred.points;
    // Total arc length, then dots every 0.55 m up to what is shown: all of it, or the first stretch.
    let total = 0;
    for (let i = 1; i < pts.length; i++) total += Math.hypot((pts[i] as { x: number }).x - (pts[i - 1] as { x: number }).x, (pts[i] as { y: number }).y - (pts[i - 1] as { y: number }).y, (pts[i] as { z: number }).z - (pts[i - 1] as { z: number }).z);
    const shown = view.guideFull ? total : Math.min(total, view.guideStretch);
    let acc = 0;
    let next = 0.9;
    let n = 0;
    for (let i = 1; i < pts.length && n < 80; i++) {
      const a = pts[i - 1] as { x: number; y: number; z: number };
      const b = pts[i] as { x: number; y: number; z: number };
      const seg = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      while (acc + seg >= next && next <= shown && n < 80) {
        const t = (next - acc) / seg;
        // The first stretch fades out as it goes: a start line and a height, not a landing.
        const fade = view.guideFull ? 1 : 1 - next / Math.max(0.01, shown);
        const s = 0.045 * (0.45 + 0.55 * fade);
        tmpM.makeScale(s, s, s);
        tmpM.setPosition(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t);
        this.guideDots.setMatrixAt(n++, tmpM);
        next += 0.55;
      }
      acc += seg;
    }
    this.guideDots.count = n;
    this.guideDots.instanceMatrix.needsUpdate = true;
    // Only the full guide says where the ball meets the house. Past the teaching houses, that is the read.
    const c = pred.contact;
    if (!view.guideFull || !c) return;
    this.landing.visible = true;
    this.landing.position.set(c.px + c.nx * 0.03, c.py + c.ny * 0.03, c.pz + c.nz * 0.03);
    this.landing.lookAt(c.px + c.nx, c.py + c.ny, c.pz + c.nz);
    const onSeam = !!pred.seam?.other;
    (this.landing.material as THREE.MeshBasicMaterial).color.setHex(onSeam ? 0xffffff : 0xf2b705);
    this.landing.scale.setScalar(onSeam ? 1.3 + Math.sin(this.time * 10) * 0.12 : 1);
    if (onSeam && pred.seam?.other) {
      const a = c.part;
      const b = pred.seam.other;
      const horizontal = Math.abs(a.y - b.y) > 0.05;
      const along = a.wall === 'left' || a.wall === 'right' ? 'z' : 'x';
      this.seamGlint.visible = true;
      this.seamGlint.position.set(horizontal ? c.px : (a.x + b.x) / 2, horizontal ? (a.y + b.y) / 2 : c.py, c.pz + c.nz * 0.03);
      if (horizontal) this.seamGlint.scale.set(along === 'x' ? 0.7 : 0.03, 0.025, along === 'z' ? 0.7 : 0.03);
      else this.seamGlint.scale.set(0.025, 0.36, 0.03);
    }
  }

  // ------------------------------------------------------------------ flag

  /**
   * The range flag: a yellow flag on a pole at the front corner of the lot, the one honest wind
   * gauge on the range. It hangs limp in still air and streams downwind as the wind builds.
   */
  private buildFlag(): void {
    if (this.flag) this.scene.remove(this.flag.group);
    const info = this.world.info;
    const g = new THREE.Group();
    const poleH = 3.9;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, poleH, 8), new THREE.MeshStandardMaterial({ color: 0xe9e4d6, roughness: 0.6 }));
    pole.position.y = poleH / 2;
    pole.castShadow = true;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), new THREE.MeshStandardMaterial({ color: 0xe9e4d6, roughness: 0.6 }));
    cap.position.y = poleH + 0.04;
    const geo = new THREE.PlaneGeometry(1.15, 0.72, 12, 4);
    geo.translate(0.575, 0, 0);
    const cloth = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xf2b705, roughness: 0.75, side: THREE.DoubleSide }));
    cloth.position.y = poleH - 0.38;
    cloth.castShadow = true;
    g.add(pole, cap, cloth);
    // The front corner on the side the tee sees best, out on the lawn.
    g.position.set(-(info.W / 2 + 1.1), 0, info.interior.maxZ + 3.2);
    this.scene.add(g);
    this.flag = { group: g, cloth, base: Float32Array.from(geo.attributes.position!.array as Float32Array) };
  }

  private updateFlag(_dt: number): void {
    const f = this.flag;
    if (!f) return;
    const wind = this.world.wind;
    const strength = Math.hypot(wind.x, wind.z);
    // Point downwind; in still air it hangs from the pole.
    if (strength > 0.01) f.cloth.rotation.y = Math.atan2(-wind.z, wind.x);
    const lift = Math.min(1, strength / 3);
    const droop = (1 - lift) * 1.35 + 0.12;
    const pos = f.cloth.geometry.attributes.position as THREE.BufferAttribute;
    const base = f.base;
    const flutter = this.reducedMotion ? 0 : 1;
    for (let i = 0; i < pos.count; i++) {
      const bx = base[i * 3] as number;
      const by = base[i * 3 + 1] as number;
      const u = bx / 1.15;
      // Swing the cloth down about the pole, then ripple it along its length, more at the free end.
      const x = bx * Math.cos(droop);
      const y = by - bx * Math.sin(droop);
      const wave = Math.sin(this.time * (5 + lift * 7) - u * 7) * (0.03 + 0.09 * lift) * u * flutter;
      pos.setXYZ(i, x, y + wave * 0.3, wave);
    }
    pos.needsUpdate = true;
    f.cloth.geometry.computeVertexNormals();
  }

  private updateCritters(dt: number): void {
    for (const b of this.birds) {
      b.t += dt;
      if (!b.fled) {
        // Little hops.
        b.g.position.y += Math.max(0, Math.sin(b.t * 2.3)) * 0.002 - (b.g.position.y > 0 ? 0 : 0);
        continue;
      }
      b.vy += 0.6 * dt;
      b.g.position.x += b.vx * dt;
      b.g.position.y += b.vy * dt;
      b.g.position.z += b.vz * dt;
      b.g.rotation.y = Math.atan2(-b.vz, b.vx);
      const flap = Math.sin(b.t * 28) * 0.9;
      const wl = b.g.getObjectByName('wl');
      const wr = b.g.getObjectByName('wr');
      if (wl) wl.rotation.x = flap;
      if (wr) wr.rotation.x = -flap;
      if (b.g.position.y > 30) b.g.visible = false;
    }
    if (this.squirrel) {
      const s = this.squirrel;
      if (s.fled) {
        s.t += dt;
        const to = s.tree;
        const d = tmpV.set(to.x - s.g.position.x, 0, to.z + 0.25 - s.g.position.z);
        const dist = d.length();
        if (dist > 0.3) {
          d.normalize();
          s.g.position.x += d.x * 4 * dt;
          s.g.position.z += d.z * 4 * dt;
          s.g.rotation.y = Math.atan2(-d.z, d.x);
          s.g.position.y = Math.abs(Math.sin(s.t * 18)) * 0.06;
        } else {
          // Up the trunk and out of sight in the leaves.
          s.g.rotation.z = Math.PI / 2;
          s.g.position.y = Math.min(4.2, s.g.position.y + 3 * dt);
          if (s.g.position.y >= 4.2) s.g.visible = false;
        }
      }
    }
    if (this.cat && this.cat.fled) {
      const c = this.cat;
      c.t += dt;
      c.g.rotation.y = Math.PI;
      c.g.position.x -= 5 * dt;
      c.g.position.y = Math.max(0, 0.6 - c.t * 1.5) + Math.abs(Math.sin(c.t * 16)) * 0.05;
      if (c.g.position.x < -16) c.g.visible = false;
    }
  }

  // ---------------------------------------------------------------- camera

  /** The aiming view (pose.ts): behind the tee, the whole house in frame at any aspect ratio. */
  aimPose(zoom: boolean): { pos: THREE.Vector3; look: THREE.Vector3; fov: number } {
    const aspect = this.width / Math.max(1, this.height);
    const p = this.dynamite ? dynamitePose(this.world.info, this.dynamite, aspect) : aimPose(this.world.info, aspect, zoom);
    return { pos: new THREE.Vector3(p.pos.x, p.pos.y, p.pos.z), look: new THREE.Vector3(p.look.x, p.look.y, p.look.z), fov: p.fov };
  }

  /**
   * Where the camera wants to be. Aiming: behind the tee. In flight: drifting a little toward the
   * ball. A roof section going: eased in toward it, further back the bigger the collapse, until
   * the play screen clears it and it goes home to the tee. The finale: wide, the whole house.
   * With reduced motion the camera stays at the tee.
   */
  private updateCamera(dt: number, view: ViewState, focus: THREE.Vector3 | null): void {
    this.dynamite = view.dynamite ?? null;
    if (view.title) {
      this.titleCamera(view.title);
      return;
    }
    const aim = this.aimPose(view.zoom);
    let pos = aim.pos.clone();
    let look = aim.look.clone();
    let fov = aim.fov;
    let rate = 3;
    const still = this.reducedMotion;
    if (still) {
      // Hold the tee view; nothing chases anything.
    } else if (view.finale) {
      // Back, up and a little round to the side: the whole house, with some depth to it as it goes.
      const wide = this.aimPose(false);
      pos = wide.pos.clone().add(tmpV.set(this.world.info.W * 0.32, 2.2, 5.5));
      look = wide.look.clone().add(tmpV.set(0, -0.4, 0));
      fov = wide.fov + 5;
      rate = 1.3;
    } else if (view.collapse) {
      const c = view.collapse;
      // Look just under where it went from, so the section sits in the clear middle of the screen
      // (between the counters and the tray) with room to fall.
      const at = new THREE.Vector3(c.x, Math.max(1.2, c.y - 0.8), c.z);
      // From where the tee camera sees it, closer in: the bigger the collapse, the further back.
      const dir = aim.pos.clone().sub(at).normalize();
      const dist = Math.min(17, 8.5 + c.size * 0.045);
      pos = at.clone().addScaledVector(dir, dist);
      pos.y = Math.max(pos.y, at.y + 1.8);
      look = at;
      fov = aim.fov - 4;
      rate = 2.2;
    } else if (view.phase === 'done') {
      // Level over: step back and take in what is left of the house.
      const wide = this.aimPose(false);
      pos = wide.pos.clone().add(new THREE.Vector3(0, 1.5, 3));
      look = wide.look.clone();
      fov = wide.fov + 2;
      rate = 1.6;
    } else if (view.phase === 'flight' && !view.dynamite) {
      const f = focus ?? this.lastFocus;
      if (focus) {
        const toward = Math.min(0.42, Math.max(0, (this.world.info.tee.z - f.z) / 40));
        pos.lerp(new THREE.Vector3(f.x * 0.4, Math.max(3, f.y + 2.5), f.z + 14), toward);
        look.lerp(f, 0.55);
        rate = 2.6;
      }
      if (this.wideT > 0) {
        const wide = this.aimPose(false);
        pos = wide.pos.clone().add(new THREE.Vector3(0, 2, 6));
        look = wide.look.clone();
        fov = wide.fov + 4;
        rate = 2;
      }
    }
    if (!this.camInit || still) {
      this.camPos.copy(pos);
      this.camLook.copy(look);
      this.camFov = fov;
      this.camInit = true;
    }
    const k = 1 - Math.exp(-rate * dt);
    this.camPos.lerp(pos, k);
    this.camLook.lerp(look, k);
    this.camFov += (fov - this.camFov) * k;
    this.camera.position.copy(this.camPos);
    if (this.fx.shake > 0 && !this.reducedMotion) {
      const s = this.fx.shake * 0.12;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
    }
    this.camera.lookAt(this.camLook);
    this.kick = this.kick > 0.02 ? this.kick * Math.exp(-dt * 9) : 0;
    const fovNow = this.camFov - this.kick;
    if (Math.abs(this.camera.fov - fovNow) > 0.01) {
      this.camera.fov = fovNow;
      this.camera.updateProjectionMatrix();
    }
  }

  /** The title: level, from behind the golfer, breathing a little. What the panel covers is kept clear. */
  private titleCamera(inset: TitleInset): void {
    const p = titlePose(this.world.info, this.width / Math.max(1, this.height), inset);
    const t = this.reducedMotion ? 0 : this.time;
    this.camera.position.set(p.pos.x + Math.sin(t * 0.16) * 0.4, p.pos.y + Math.sin(t * 0.11 + 1) * 0.1, p.pos.z + Math.sin(t * 0.09) * 0.4);
    this.camera.lookAt(p.look.x, this.camera.position.y, p.look.z);
    this.camera.fov = p.fov;
    this.camera.setViewOffset(this.width, this.height, (0.5 - p.cx) * this.width, (0.5 - p.cy) * this.height, this.width, this.height);
  }

  /** A punch of the camera: a quick zoom in that eases straight back out. */
  punch(deg: number): void {
    if (!this.reducedMotion) this.kick = Math.max(this.kick, deg);
  }

  /** The camera is back at the tee: a touch picks what it looks like it picks. */
  atTee(): boolean {
    const aim = this.aimPose(false);
    return this.camPos.distanceTo(aim.pos) < 0.2 && this.camLook.distanceTo(aim.look) < 0.2 && Math.abs(this.camFov - aim.fov) < 0.5;
  }

  /** Jump the camera to its target pose (after a restart or resize). */
  snapCamera(): void {
    this.camInit = false;
  }

  render(): void {
    const ratio = this.governor.tick(performance.now());
    if (ratio !== null) {
      this.renderer.setPixelRatio(ratio);
      holdRatio(ratio < this.fullRatio * 0.99 ? ratio : Infinity);
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    this.env3.dispose();
    this.renderer.dispose();
    // Browsers cap live WebGL contexts; give this one back now rather than when it is collected.
    this.renderer.forceContextLoss();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry?.dispose();
        const mat = m.material;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose();
      }
    });
  }
}
