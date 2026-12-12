import * as THREE from 'three';
import { board } from '../../foreman/render/range';
import { ARM_Y, TELEGRAPH, driveTime, stickAt, type Grade, type Range } from '../sim/dynamite';
import type { SimEvent, Stick, World } from '../sim/world';
import type { GolfRenderer } from './scene';

/**
 * Everything Dynamite Golf adds to the picture: the two trap houses, the sticks in the air, the
 * drive's tracer, the blast, the mark a miss leaves and the first round's ghost. It reads the
 * simulation and never writes to it. All of it is pooled: nothing is allocated while a round runs.
 */

const RED = 0xcf2a1b;
const PALE = 0xfff3d2;
const GLOW_MAX = 260;
const PUFF_MAX = 110;
const STREAK_MAX = 48;

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const tmpC = new THREE.Color();
const tmpC2 = new THREE.Color();
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const pose = { x: 0, y: 0, vx: 0, vy: 0, skipped: false, down: false };

const wood = (color: number): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color, roughness: 0.95 });

function box(w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  b.position.set(x, y, z);
  b.castShadow = true;
  b.receiveShadow = true;
  return b;
}

/** Sun-bleached planks: grey-brown boards with gaps, knots and a few that have been replaced. */
function plankTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  let seed = 41;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const tones = ['#8d7a62', '#97846a', '#7f6d57', '#a08c70', '#86745d'];
  for (let i = 0; i < 8; i++) {
    g.fillStyle = tones[Math.floor(rnd() * tones.length)] as string;
    g.fillRect(i * 16, 0, 16, 128);
    g.fillStyle = 'rgba(40,30,22,0.55)';
    g.fillRect(i * 16, 0, 1.5, 128);
    for (let k = 0; k < 9; k++) {
      g.fillStyle = rnd() < 0.5 ? 'rgba(255,240,215,0.1)' : 'rgba(50,38,28,0.14)';
      g.fillRect(i * 16 + 2 + rnd() * 11, rnd() * 128, 1, 10 + rnd() * 40);
    }
    if (rnd() < 0.4) {
      g.fillStyle = 'rgba(46,34,25,0.6)';
      g.beginPath();
      g.ellipse(i * 16 + 8, rnd() * 128, 2.2, 3.4, 0, 0, Math.PI * 2);
      g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Trap {
  group: THREE.Group;
  arm: THREE.Group;
  flag: THREE.Group;
  cloth: THREE.Mesh;
  load: THREE.Group;
  side: -1 | 1;
  /** 0 at rest, 1 cocked. */
  cock: number;
  /** Seconds since it fired (the arm whips through and rattles), or -1. */
  fired: number;
  calling: boolean;
}

/**
 * A trap house, built to match the range: a low shed of weathered boards under a sheet of rusty
 * tin, a hand-painted sign on the side the tee sees, a spring arm on top and a red flag that goes
 * up when it is about to throw.
 */
function buildTrap(side: -1 | 1, planks: THREE.Texture, bundle: () => THREE.Group): Trap {
  const g = new THREE.Group();
  const boards = new THREE.MeshStandardMaterial({ map: planks, roughness: 0.95 });
  const dark = wood(0x4f4033);
  const tin = new THREE.MeshStandardMaterial({ color: 0x8f7767, roughness: 0.7, metalness: 0.35 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x4a4f55, roughness: 0.5, metalness: 0.6 });
  g.add(box(1.7, 1.0, 1.3, boards, 0, 0.5, 0));
  // Corner posts and a sill, darker, so it reads as built rather than as a box.
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(box(0.11, 1.08, 0.11, dark, sx * 0.84, 0.54, sz * 0.64));
  g.add(box(1.84, 0.09, 1.44, dark, 0, 0.045, 0));
  // The roof: one sheet of tin, sloping down toward the house it throws across.
  const roof = box(2.0, 0.05, 1.6, tin, 0, 1.1, 0);
  roof.rotation.z = side * 0.16;
  g.add(roof);
  for (let i = -3; i <= 3; i++) {
    const rib = box(0.05, 0.035, 1.6, tin, i * 0.3, 1.125 + side * i * 0.3 * 0.16, 0);
    rib.rotation.z = side * 0.16;
    g.add(rib);
  }
  // The sign, hand-painted, nailed on a little crooked.
  const sign = side < 0 ? board('TNT', 1.0, 0.5, '#f2b705', '#1b1a18') : board('KEEP BACK', 1.3, 0.42, '#efe8da', '#b23a2a');
  sign.position.set(side * 0.05, 0.56, 0.66);
  sign.rotation.z = side * 0.045;
  g.add(sign);
  // A spare crate by the door, for the finale.
  const crate = box(0.5, 0.42, 0.5, wood(0xa98a5c), side * 1.25, 0.21, 0.35);
  crate.rotation.y = 0.3 * side;
  g.add(crate, box(0.52, 0.05, 0.52, dark, side * 1.25, 0.44, 0.35));

  // The spring arm: a pivot post through the roof, a coil, and a steel arm with a cup on the end.
  const post = box(0.12, 0.62, 0.12, dark, 0, 1.36, 0);
  g.add(post);
  const arm = new THREE.Group();
  arm.position.set(0, 1.6, 0);
  const bar = box(1.05, 0.06, 0.09, steel, 0.52, 0, 0);
  const cup = box(0.3, 0.05, 0.34, steel, 1.02, 0.05, 0);
  const lip = box(0.04, 0.16, 0.34, steel, 1.17, 0.1, 0);
  arm.add(bar, cup, lip);
  for (let i = 0; i < 4; i++) {
    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.022, 6, 14), steel);
    coil.position.set(0, 0, -0.09 + i * 0.06);
    coil.castShadow = true;
    arm.add(coil);
  }
  // What is loaded in the cup while it is cocked.
  const load = bundle();
  load.scale.setScalar(0.92);
  load.position.set(1.0, 0.27, 0);
  load.visible = false;
  arm.add(load);
  g.add(arm);

  // The flag: down along the wall at rest, straight up while it calls.
  const flag = new THREE.Group();
  flag.position.set(side * 0.78, 1.0, 0.7);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.25, 6), new THREE.MeshStandardMaterial({ color: 0xe9e4d6, roughness: 0.6 }));
  pole.position.y = 0.625;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.24, 0, 0, -0.24, 0, 0.62, 0, 0], 3));
  geo.computeVertexNormals();
  const cloth = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xe5341f, side: THREE.DoubleSide }));
  cloth.position.set(0, 1.0, 0);
  flag.add(pole, cloth);
  flag.rotation.z = side * 1.9;
  g.add(flag);
  return { group: g, arm, flag, cloth, load, side, cock: 0, fired: -1, calling: false };
}

/** Three sticks taped together, about a metre long, with a pale rim so it reads against any wall. */
function buildBundle(outline: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const red = new THREE.MeshStandardMaterial({ color: RED, roughness: 0.55, emissive: 0x4a0a05 });
  const cap = new THREE.MeshStandardMaterial({ color: 0xf0dfc0, roughness: 0.8 });
  const tape = new THREE.MeshStandardMaterial({ color: 0x241f1b, roughness: 0.9 });
  const L = 1.12;
  const R = 0.115;
  const offs: Array<[number, number]> = [[0.12, 0], [-0.07, 0.115], [-0.07, -0.115]];
  const stickGeo = new THREE.CylinderGeometry(R, R, L, 10);
  stickGeo.rotateZ(Math.PI / 2);
  const capGeo = new THREE.CylinderGeometry(R * 0.82, R * 0.82, 0.03, 10);
  capGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(R + 0.075, R + 0.075, L + 0.15, 10);
  rimGeo.rotateZ(Math.PI / 2);
  for (const [y, z] of offs) {
    const s = new THREE.Mesh(stickGeo, red);
    s.position.set(0, y, z);
    s.castShadow = true;
    g.add(s);
    for (const e of [-1, 1]) {
      const c = new THREE.Mesh(capGeo, cap);
      c.position.set(e * (L / 2 + 0.012), y, z);
      g.add(c);
    }
    const rim = new THREE.Mesh(rimGeo, outline);
    rim.position.set(0, y, z);
    g.add(rim);
  }
  const bandGeo = new THREE.CylinderGeometry(0.245, 0.245, 0.09, 12);
  bandGeo.rotateZ(Math.PI / 2);
  for (const e of [-1, 1]) {
    const b = new THREE.Mesh(bandGeo, tape);
    b.position.set(e * 0.3, 0.005, 0);
    g.add(b);
  }
  // The fuse, out of one end.
  const fuse = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 5), tape);
  fuse.position.set(L / 2 + 0.11, 0.2, 0);
  fuse.rotation.z = -0.75;
  g.add(fuse);
  return g;
}

/** The whole crate, for the last swing: slatted pine, TNT stencilled on every side that shows. */
function buildCrate(outline: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const pine = wood(0xb89662);
  const dark = wood(0x6d5236);
  const S = 1.3;
  g.add(box(S, S, S, pine, 0, 0, 0));
  for (const e of [-1, 1]) {
    g.add(box(S + 0.06, 0.13, S + 0.06, dark, 0, e * (S / 2 - 0.1), 0));
    g.add(box(0.13, S + 0.06, S + 0.06, dark, e * (S / 2 - 0.1), 0, 0));
  }
  for (const [ry, x, z] of [[0, 0, S / 2 + 0.036], [Math.PI, 0, -S / 2 - 0.036], [Math.PI / 2, S / 2 + 0.036, 0], [-Math.PI / 2, -S / 2 - 0.036, 0]] as Array<[number, number, number]>) {
    const b = board('TNT', 0.86, 0.5, '#efe0b8', '#b3261a');
    b.castShadow = false;
    b.rotation.y = ry;
    b.position.set(x, 0, z);
    g.add(b);
  }
  const rim = new THREE.Mesh(new THREE.BoxGeometry(S + 0.26, S + 0.26, S + 0.26), outline);
  g.add(rim);
  return g;
}

interface StickView {
  group: THREE.Group;
  spark: THREE.Mesh;
  id: number;
  spin: number;
  smoke: number;
  crate: boolean;
}

export interface DynamiteFrame {
  /** How hard the player is pulling right now (0..1), or null with no thumb down. */
  pull: number | null;
  /** How strongly to show the ghost that runs ahead of the stick (0: not at all). */
  ghost: number;
  /** The sim is held for a hit-stop: nothing here should advance but the flash. */
  frozen: boolean;
}

export class DynamiteView {
  readonly group = new THREE.Group();
  private r: GolfRenderer;
  private world: World;
  private range: Range;
  private traps: Trap[] = [];
  private sticks: StickView[] = [];
  private crate: StickView;
  private outline = new THREE.MeshBasicMaterial({ color: PALE, side: THREE.BackSide });
  private planks = plankTexture();
  // Bright, additive bits: fuse sparks, embers, the starburst at contact.
  private glow: THREE.InstancedMesh;
  private gp = new Float32Array(GLOW_MAX * 3);
  private gv = new Float32Array(GLOW_MAX * 3);
  private gl = new Float32Array(GLOW_MAX);
  private gt = new Float32Array(GLOW_MAX);
  private gs = new Float32Array(GLOW_MAX);
  private gg = new Float32Array(GLOW_MAX);
  private gc = new Float32Array(GLOW_MAX * 3);
  private gn = 0;
  // Fire that turns to smoke: each puff cools from its own colour to soot, hangs and drifts.
  private puffs: THREE.InstancedMesh;
  private pp = new Float32Array(PUFF_MAX * 3);
  private pv = new Float32Array(PUFF_MAX * 3);
  private pl = new Float32Array(PUFF_MAX);
  private pt = new Float32Array(PUFF_MAX);
  private ps = new Float32Array(PUFF_MAX);
  private pc = new Float32Array(PUFF_MAX * 6);
  private pn = 0;
  // The drive's tracer: a run of short bright segments that thin out behind the ball.
  private streak: THREE.InstancedMesh;
  private sa = new Float32Array(STREAK_MAX * 6);
  private sl = new Float32Array(STREAK_MAX);
  private sn = 0;
  private last = new Map<number, { x: number; y: number; z: number }>();
  private cores: Array<{ mesh: THREE.Mesh; t: number; total: number; r: number }> = [];
  private light: THREE.PointLight;
  private lightT = 0;
  private marks: Array<{ g: THREE.Group; t: number; mats: THREE.MeshBasicMaterial[] }> = [];
  private ghost: THREE.Group;
  private ghostMats: THREE.MeshBasicMaterial[] = [];
  private flashStick: THREE.Group;
  private flashT = 0;
  private time = 0;
  reducedMotion = false;

  constructor(r: GolfRenderer, world: World, range: Range) {
    this.r = r;
    this.world = world;
    this.range = range;
    this.reducedMotion = r.reducedMotion;
    for (const side of [-1, 1] as const) {
      const t = buildTrap(side, this.planks, () => buildBundle(this.outline));
      this.traps.push(t);
      this.group.add(t.group);
    }
    for (let i = 0; i < 3; i++) this.sticks.push(this.stickView(buildBundle(this.outline), false));
    this.crate = this.stickView(buildCrate(this.outline), true);

    const glowMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this.glow = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), glowMat, GLOW_MAX);
    const puffMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.78, depthWrite: false });
    // Soft at the silhouette, like the range's dust: a cloud, not a ball.
    puffMat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPuffN;\nvarying vec3 vPuffV;').replace('#include <project_vertex>', '#include <project_vertex>\nvPuffN = normalize(normalMatrix * mat3(instanceMatrix) * normal);\nvPuffV = -mvPosition.xyz;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPuffN;\nvarying vec3 vPuffV;').replace('#include <opaque_fragment>', 'diffuseColor.a *= smoothstep(0.05, 0.75, abs(dot(normalize(vPuffN), normalize(vPuffV))));\n#include <opaque_fragment>');
    };
    this.puffs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), puffMat, PUFF_MAX);
    const streakMat = new THREE.MeshBasicMaterial({ color: 0xfffbe6, transparent: true, opacity: 0.95, depthWrite: false });
    this.streak = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), streakMat, STREAK_MAX);
    for (const m of [this.glow, this.puffs, this.streak]) {
      m.count = 0;
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(m);
    }
    this.puffs.renderOrder = 3;
    this.glow.renderOrder = 4;
    this.streak.renderOrder = 4;
    for (let i = 0; i < 4; i++) {
      const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      mesh.visible = false;
      mesh.renderOrder = 5;
      this.group.add(mesh);
      this.cores.push({ mesh, t: 0, total: 1, r: 1 });
    }
    // One light, always in the scene at zero, so a blast never costs a shader rebuild.
    this.light = new THREE.PointLight(0xffb060, 0, 30, 1.6);
    this.group.add(this.light);

    // The mark a miss leaves on the plane: a pale ring with a dark rim, where the ball went through.
    for (let i = 0; i < 3; i++) {
      const g = new THREE.Group();
      const rim = new THREE.MeshBasicMaterial({ color: 0x1d1814, transparent: true, depthTest: false });
      const ring = new THREE.MeshBasicMaterial({ color: PALE, transparent: true, depthTest: false });
      const a = new THREE.Mesh(new THREE.RingGeometry(0.33, 0.47, 28), rim);
      const b = new THREE.Mesh(new THREE.RingGeometry(0.36, 0.44, 28), ring);
      a.renderOrder = 7;
      b.renderOrder = 8;
      g.add(a, b);
      g.visible = false;
      this.group.add(g);
      this.marks.push({ g, t: 0, mats: [rim, ring] });
    }
    // The first round's ghost: where the ball would meet the stick at the pull held right now.
    this.ghost = new THREE.Group();
    const gr = new THREE.MeshBasicMaterial({ color: 0x1d1814, transparent: true, depthTest: false });
    const gw = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthTest: false });
    const ga = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.68, 32), gr);
    const gb = new THREE.Mesh(new THREE.RingGeometry(0.53, 0.65, 32), gw);
    const gd = new THREE.Mesh(new THREE.CircleGeometry(0.09, 16), gw);
    ga.renderOrder = 7;
    gb.renderOrder = 8;
    gd.renderOrder = 8;
    this.ghost.add(ga, gb, gd);
    this.ghost.visible = false;
    this.ghostMats = [gr, gw];
    this.group.add(this.ghost);
    // The stick as it is at contact, held white for the hit-stop.
    this.flashStick = buildBundle(new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.BackSide }));
    const white = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.flashStick.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.material = white;
        m.castShadow = false;
      }
    });
    this.flashStick.visible = false;
    this.group.add(this.flashStick);
    r.scene.add(this.group);
    this.load(world, range);
  }

  private stickView(group: THREE.Group, crate: boolean): StickView {
    const spark = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 1), new THREE.MeshBasicMaterial({ color: 0xfff1a8, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    spark.position.set(crate ? 0.75 : 0.78, crate ? 0.85 : 0.33, 0);
    spark.renderOrder = 5;
    group.add(spark);
    group.visible = false;
    this.group.add(group);
    return { group, spark, id: -1, spin: 0, smoke: 0, crate };
  }

  /** A new round (or a retry): same pieces, new world. */
  load(world: World, range: Range): void {
    this.world = world;
    this.range = range;
    for (const t of this.traps) {
      t.group.position.set(t.side * range.trapX, 0, range.planeZ);
      t.cock = 0;
      t.fired = -1;
      t.calling = false;
      t.load.visible = false;
    }
    for (const s of [...this.sticks, this.crate]) {
      s.group.visible = false;
      s.id = -1;
    }
    this.gn = this.pn = this.sn = 0;
    this.glow.count = this.puffs.count = this.streak.count = 0;
    this.last.clear();
    for (const c of this.cores) c.mesh.visible = false;
    for (const m of this.marks) m.g.visible = false;
    this.light.intensity = 0;
    this.flashStick.visible = false;
    this.flashT = 0;
  }

  /** The caddie has called it: the trap on that side cocks its arm and puts its flag up. */
  telegraph(side: -1 | 0 | 1, crate: boolean): void {
    for (const t of this.traps) {
      if (side !== 0 && t.side !== side) continue;
      t.calling = true;
      t.fired = -1;
      t.load.visible = !crate;
    }
  }

  // ---------------------------------------------------------------- pools

  private spark(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, color: number, gravity: number): void {
    const k = this.gn < GLOW_MAX ? this.gn++ : Math.floor(Math.random() * GLOW_MAX);
    this.gp[k * 3] = x;
    this.gp[k * 3 + 1] = y;
    this.gp[k * 3 + 2] = z;
    this.gv[k * 3] = vx;
    this.gv[k * 3 + 1] = vy;
    this.gv[k * 3 + 2] = vz;
    this.gl[k] = this.gt[k] = life;
    this.gs[k] = size;
    this.gg[k] = gravity;
    tmpC.setHex(color);
    this.gc[k * 3] = tmpC.r;
    this.gc[k * 3 + 1] = tmpC.g;
    this.gc[k * 3 + 2] = tmpC.b;
  }

  private puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, from: number, to: number): void {
    const k = this.pn < PUFF_MAX ? this.pn++ : Math.floor(Math.random() * PUFF_MAX);
    this.pp[k * 3] = x;
    this.pp[k * 3 + 1] = y;
    this.pp[k * 3 + 2] = z;
    this.pv[k * 3] = vx;
    this.pv[k * 3 + 1] = vy;
    this.pv[k * 3 + 2] = vz;
    this.pl[k] = this.pt[k] = life;
    this.ps[k] = size;
    tmpC.setHex(from);
    tmpC2.setHex(to);
    this.pc.set([tmpC.r, tmpC.g, tmpC.b, tmpC2.r, tmpC2.g, tmpC2.b], k * 6);
  }

  // --------------------------------------------------------------- events

  ingest(events: SimEvent[]): void {
    for (const e of events) {
      if (e.t === 'toss') {
        for (const t of this.traps) {
          if (t.side !== e.side) continue;
          t.calling = false;
          t.fired = 0;
          t.load.visible = false;
          // A puff of dust off the roof as the arm lets go.
          this.r.fx.puff(t.group.position.x, 1.5, t.group.position.z, 3, 0.7, 0.5);
        }
      } else if (e.t === 'skip') {
        this.r.fx.puff(e.x, 0.1, e.z, 4, 0.7, 0.5);
        this.r.fx.burst('dust', e.x, 0.1, e.z, 8, 3, 0.06);
      } else if (e.t === 'dud') {
        // A dud: a thud and a puff of dust. Nothing else.
        this.r.fx.puff(e.x, 0.12, e.z, e.crate ? 8 : 5, e.crate ? 1.6 : 0.9, 0.45);
        this.r.fx.burst('dust', e.x, 0.1, e.z, e.crate ? 14 : 7, 2.2, 0.06);
        if (e.crate) this.r.fx.burst('wood', e.x, 0.3, e.z, 16, 3.5, 0.14);
      } else if (e.t === 'pass') this.mark(e.x, e.y, e.z);
      else if (e.t === 'blast' && e.stick !== undefined) this.blast(e.x, e.y, e.z, e.r, e.grade ?? 'solid');
    }
  }

  /**
   * Ball meets stick. Shown at once, before the blast: the stick goes white where it was hit and
   * throws a starburst along the ball's line. The play screen holds the sim for a beat on this frame.
   */
  contact(x: number, y: number, z: number, grade: Grade, crate: boolean, hold: number): void {
    const view = crate ? this.crate : this.sticks.find((s) => s.group.visible) ?? this.sticks[0];
    if (hold > 0 && view && !crate) {
      this.flashStick.position.set(x, y, z);
      this.flashStick.quaternion.copy(view.group.quaternion);
      this.flashStick.scale.setScalar(1.12 * this.big());
      this.flashStick.visible = true;
      this.flashT = hold;
    }
    const n = grade === 'dead' ? 22 : grade === 'solid' ? 16 : 9;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.3;
      const sp = 9 + Math.random() * 9;
      this.spark(x, y, z, Math.cos(a) * sp, Math.sin(a) * sp, (Math.random() - 0.5) * 3, 0.16 + Math.random() * 0.1, 0.09, 0xffffff, 0);
    }
  }

  /**
   * The blast: a white-hot core that goes yellow then orange, a shock ring, fire that cools to black
   * smoke and hangs, embers, shreds of red wrapper, and dust shaken off the roof above it.
   */
  private blast(x: number, y: number, z: number, R: number, grade: Grade | 'lit' | 'crate'): void {
    const fx = this.r.fx;
    const big = grade === 'crate' ? 2 : grade === 'dead' ? 1.25 : grade === 'clipped' ? 0.7 : 1;
    const q = fx.quality;
    const core = this.cores.find((c) => c.t <= 0) ?? this.cores[0];
    if (core) {
      core.mesh.visible = true;
      core.mesh.position.set(x, y, z);
      core.t = core.total = this.reducedMotion ? 0.3 : 0.26 + 0.08 * big;
      core.r = R * 0.5;
    }
    this.light.position.set(x, y, z + 1.5);
    this.light.distance = R * 5;
    this.lightT = 1;
    // Shock rings: one facing the tee, one rolling out over the lawn if it was low.
    fx.ring(x, y, z + 0.1, 0, 0, 1, R * 1.25, 0xfff3d2, 0.42);
    fx.ring(x, y, z + 0.1, 0, 0, 1, R * 0.7, 0xffb347, 0.3);
    if (y < R) fx.ring(x, 0.06, z, 0, 1, 0, R * 1.5, 0xe9d3a8, 0.6);
    // Fire to smoke. The first puffs are hot and fast; the later ones are already soot.
    const n = Math.round((grade === 'crate' ? 44 : 22) * big * (0.6 + 0.4 * q));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const b = (Math.random() - 0.5) * Math.PI;
      const sp = (1.5 + Math.random() * 3.2) * big;
      const hot = i < n * 0.45;
      this.puff(
        x + Math.cos(a) * 0.3,
        y + Math.sin(b) * 0.3,
        z + Math.sin(a) * 0.3,
        Math.cos(a) * Math.cos(b) * sp + 0.5,
        Math.sin(b) * sp * 0.7 + 0.9,
        Math.sin(a) * Math.cos(b) * sp * 0.6,
        hot ? 1.3 + Math.random() * 0.8 : 2.2 + Math.random() * 1.6,
        R * (hot ? 0.15 : 0.17) * (0.6 + Math.random() * 0.7),
        hot ? (Math.random() < 0.5 ? 0xffe08a : 0xff9a3c) : 0x6b4a36,
        hot ? 0x3a322c : 0x26211d,
      );
    }
    // Embers arc out and fall; shreds of wrapper flutter down after them.
    const em = Math.round(30 * big * q);
    for (let i = 0; i < em; i++) {
      const a = Math.random() * Math.PI * 2;
      const up = Math.random();
      const sp = (5 + Math.random() * 9) * Math.sqrt(big);
      this.spark(x, y, z, Math.cos(a) * sp, (up - 0.25) * sp, Math.sin(a) * sp * 0.7, 0.7 + Math.random() * 1.1, 0.05 + Math.random() * 0.05, Math.random() < 0.6 ? 0xffa23a : 0xffd98a, 7);
    }
    fx.burst('paper', x, y, z, Math.round(26 * big), 5.5, 0.11);
    fx.burst('dust', x, y, z, Math.round(18 * big), 8, 0.09);
    if (grade === 'crate') fx.burst('wood', x, y, z, 40, 9, 0.2);
    // Dust shaken off the roof: little puffs along the eaves and the ridge, wherever the blast was.
    const info = this.world.info;
    const shakes = grade === 'clipped' ? 3 : 6;
    for (let i = 0; i < shakes; i++) {
      const px = (Math.random() - 0.5) * info.W;
      const ridge = Math.random() < 0.4;
      fx.puff(px, ridge ? info.ridgeY : info.wallTop + 0.15, ridge ? -info.D / 2 : 0.5, 1, 0.55, 0.15);
    }
    fx.shake = Math.min(1, fx.shake + 0.45 * big);
  }

  private mark(x: number, y: number, z: number): void {
    const m = this.marks.find((k) => k.t <= 0) ?? this.marks[0];
    if (!m) return;
    m.g.position.set(x, y, z);
    m.g.visible = true;
    m.t = 2.2;
  }

  // --------------------------------------------------------------- update

  update(dt: number, f: DynamiteFrame): void {
    dt = Math.max(0, Math.min(0.1, dt));
    this.time += dt;
    const cam = this.r.camera;
    const live = f.frozen ? 0 : dt;

    // Traps: cock while calling, whip through on the throw, settle.
    for (const t of this.traps) {
      if (t.calling) t.cock = Math.min(1, t.cock + dt / (TELEGRAPH * 0.8));
      else if (t.fired >= 0) {
        t.fired += dt;
        t.cock = Math.max(0, t.cock - dt * 14);
        if (t.fired > 1.2) t.fired = -1;
      }
      // At rest the arm lies back, away from the house; cocked it is wound right down; fired it swings up and over toward the house.
      const rest = 2.5;
      const cocked = 3.25;
      const thrown = 0.85;
      let a = rest + (cocked - rest) * t.cock;
      if (t.fired >= 0) {
        const k = Math.min(1, t.fired / 0.07);
        const ring = this.reducedMotion ? 0 : Math.sin(t.fired * 38) * 0.22 * Math.exp(-t.fired * 6);
        a = t.fired < 0.5 ? cocked + (thrown - cocked) * k + ring : thrown + (rest - thrown) * Math.min(1, (t.fired - 0.5) / 0.6);
      } else if (t.calling && !this.reducedMotion) a += Math.sin(this.time * 46) * 0.012 * t.cock;
      // The left trap throws to the right: mirror the arm for the right one.
      t.arm.rotation.z = t.side < 0 ? a : Math.PI - a;
      t.arm.scale.y = t.side < 0 ? 1 : -1;
      const up = t.calling ? 1 : 0;
      const target = t.side * 1.9 * (1 - up);
      t.flag.rotation.z += (target - t.flag.rotation.z) * Math.min(1, dt * 14);
      t.cloth.rotation.y = this.reducedMotion ? 0 : Math.sin(this.time * 9 + t.side) * 0.35;
    }

    // Sticks: wherever the sim says, spinning, fuse sparking, a thin line of smoke behind.
    const used = new Set<StickView>();
    for (const s of this.world.sticks) {
      if (!s.alive) continue;
      const v = s.crate ? this.crate : (this.sticks.find((k) => k.id === s.id) ?? this.sticks.find((k) => !used.has(k) && (k.id < 0 || !this.alive(k.id))));
      if (!v) continue;
      if (v.id !== s.id) {
        v.id = s.id;
        v.spin = Math.random() * 6;
        v.smoke = 0;
      }
      used.add(v);
      v.group.visible = true;
      v.group.position.set(s.x, s.y, s.z);
      // Drawn up to its hit zone: on a phone the whole range is a few hundred pixels across.
      v.group.scale.setScalar(s.crate ? 1 : this.big());
      // Spinning in the plane, so the long side always faces the tee.
      v.spin += live * (s.crate ? 1.6 : s.loose ? 19 : 8.5) * -s.th.side;
      if (s.crate) v.group.rotation.set(v.spin * 0.4, v.spin * 0.7, v.spin);
      else v.group.quaternion.setFromAxisAngle(Z_AXIS, v.spin);
      const flick = 0.75 + Math.random() * 0.6;
      v.spark.scale.setScalar(flick * (s.fuse >= 0 ? 1.7 : 1));
      if (live > 0) this.trail(s, v, live);
    }
    for (const v of [...this.sticks, this.crate]) if (!used.has(v)) v.group.visible = false;

    // The held white stick at contact.
    if (this.flashT > 0) {
      this.flashT -= dt;
      if (this.flashT <= 0) this.flashStick.visible = false;
    }

    // The tracer: a bright segment for every stretch the drive covered this frame.
    for (const b of this.world.balls) {
      if (!b.def.plow) continue;
      const was = this.last.get(b.id);
      if (!b.alive) {
        if (was) this.last.delete(b.id);
        continue;
      }
      if (b.age <= 0) continue;
      const from = was ?? { x: b.launchX, y: b.launchY, z: b.launchZ };
      if (Math.hypot(b.x - from.x, b.y - from.y, b.z - from.z) > 0.05) {
        const k = this.sn < STREAK_MAX ? this.sn++ : 0;
        this.sa.set([from.x, from.y, from.z, b.x, b.y, b.z], k * 6);
        this.sl[k] = 1;
      }
      if (was) {
        was.x = b.x;
        was.y = b.y;
        was.z = b.z;
      } else this.last.set(b.id, { x: b.x, y: b.y, z: b.z });
    }
    let alive = 0;
    for (let i = 0; i < this.sn; i++) {
      const l = (this.sl[i] as number) - dt / 0.32;
      if (l <= 0) continue;
      if (alive !== i) this.sa.copyWithin(alive * 6, i * 6, i * 6 + 6);
      this.sl[alive] = l;
      const o = alive * 6;
      const ax = this.sa[o] as number;
      const ay = this.sa[o + 1] as number;
      const az = this.sa[o + 2] as number;
      const bx = this.sa[o + 3] as number;
      const by = this.sa[o + 4] as number;
      const bz = this.sa[o + 5] as number;
      const len = Math.hypot(bx - ax, by - ay, bz - az);
      tmpV.set((bx - ax) / len, (by - ay) / len, (bz - az) / len);
      tmpQ.setFromUnitVectors(Z_AXIS, tmpV);
      const w = 0.035 + 0.11 * l * l;
      tmpM.compose(tmpV.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), tmpQ, tmpS.set(w, w, len + 0.02));
      this.streak.setMatrixAt(alive, tmpM);
      alive++;
    }
    this.sn = alive;
    this.streak.count = alive;
    this.streak.instanceMatrix.needsUpdate = true;

    // Glow bits.
    alive = 0;
    for (let i = 0; i < this.gn; i++) {
      const l = (this.gl[i] as number) - dt;
      if (l <= 0) continue;
      if (alive !== i) {
        this.gp.copyWithin(alive * 3, i * 3, i * 3 + 3);
        this.gv.copyWithin(alive * 3, i * 3, i * 3 + 3);
        this.gc.copyWithin(alive * 3, i * 3, i * 3 + 3);
        this.gt[alive] = this.gt[i] as number;
        this.gs[alive] = this.gs[i] as number;
        this.gg[alive] = this.gg[i] as number;
      }
      this.gl[alive] = l;
      const o = alive * 3;
      this.gv[o + 1] = (this.gv[o + 1] as number) - (this.gg[alive] as number) * dt;
      const drag = 1 - Math.min(1, dt * 1.6);
      for (let a = 0; a < 3; a++) {
        this.gv[o + a] = (this.gv[o + a] as number) * drag;
        this.gp[o + a] = (this.gp[o + a] as number) + (this.gv[o + a] as number) * dt;
      }
      if ((this.gp[o + 1] as number) < 0.04) {
        this.gp[o + 1] = 0.04;
        this.gv[o + 1] = -(this.gv[o + 1] as number) * 0.3;
      }
      const k = l / (this.gt[alive] as number);
      const s = (this.gs[alive] as number) * (0.3 + 0.7 * k);
      tmpM.makeScale(s, s, s);
      tmpM.setPosition(this.gp[o] as number, this.gp[o + 1] as number, this.gp[o + 2] as number);
      this.glow.setMatrixAt(alive, tmpM);
      this.glow.setColorAt(alive, tmpC.setRGB((this.gc[o] as number) * k, (this.gc[o + 1] as number) * k, (this.gc[o + 2] as number) * k));
      alive++;
    }
    this.gn = alive;
    this.glow.count = alive;
    this.glow.instanceMatrix.needsUpdate = true;
    if (this.glow.instanceColor) this.glow.instanceColor.needsUpdate = true;

    // Fire and smoke.
    alive = 0;
    for (let i = 0; i < this.pn; i++) {
      const l = (this.pl[i] as number) - dt;
      if (l <= 0) continue;
      if (alive !== i) {
        this.pp.copyWithin(alive * 3, i * 3, i * 3 + 3);
        this.pv.copyWithin(alive * 3, i * 3, i * 3 + 3);
        this.pc.copyWithin(alive * 6, i * 6, i * 6 + 6);
        this.pt[alive] = this.pt[i] as number;
        this.ps[alive] = this.ps[i] as number;
      }
      this.pl[alive] = l;
      const o = alive * 3;
      // It bursts out, stalls, then hangs and drifts downwind as it rises.
      const slow = 1 - Math.min(1, dt * 2.6);
      this.pv[o] = (this.pv[o] as number) * slow + 0.5 * dt;
      this.pv[o + 1] = (this.pv[o + 1] as number) * slow + 0.9 * dt;
      this.pv[o + 2] = (this.pv[o + 2] as number) * slow;
      for (let a = 0; a < 3; a++) this.pp[o + a] = (this.pp[o + a] as number) + (this.pv[o + a] as number) * dt;
      const age = 1 - l / (this.pt[alive] as number);
      const grow = Math.min(1, age * 5) * (1 + age * 0.9);
      const fade = Math.min(1, l / 0.9);
      const s = (this.ps[alive] as number) * grow * fade;
      tmpM.makeScale(s, s * 0.9, s);
      tmpM.setPosition(this.pp[o] as number, this.pp[o + 1] as number, this.pp[o + 2] as number);
      this.puffs.setMatrixAt(alive, tmpM);
      const c = alive * 6;
      const k = Math.min(1, age * 3.2);
      this.puffs.setColorAt(alive, tmpC.setRGB((this.pc[c] as number) + ((this.pc[c + 3] as number) - (this.pc[c] as number)) * k, (this.pc[c + 1] as number) + ((this.pc[c + 4] as number) - (this.pc[c + 1] as number)) * k, (this.pc[c + 2] as number) + ((this.pc[c + 5] as number) - (this.pc[c + 2] as number)) * k));
      alive++;
    }
    this.pn = alive;
    this.puffs.count = alive;
    this.puffs.instanceMatrix.needsUpdate = true;
    if (this.puffs.instanceColor) this.puffs.instanceColor.needsUpdate = true;

    // The core: white, then yellow, then orange, gone in a third of a second.
    for (const c of this.cores) {
      if (c.t <= 0) continue;
      c.t -= dt;
      const k = 1 - Math.max(0, c.t) / c.total;
      const mat = c.mesh.material as THREE.MeshBasicMaterial;
      if (k < 0.3) mat.color.setRGB(1, 1, 1 - k * 1.2);
      else mat.color.setRGB(1, 0.92 - (k - 0.3) * 0.75, 0.62 - (k - 0.3) * 0.85);
      mat.opacity = this.reducedMotion ? 0.55 * (1 - k) : 1 - k * k;
      c.mesh.scale.setScalar(c.r * (0.35 + 0.65 * Math.sqrt(k)));
      if (c.t <= 0) c.mesh.visible = false;
    }
    if (this.lightT > 0) {
      this.lightT = Math.max(0, this.lightT - dt * 3.4);
      this.light.intensity = this.reducedMotion ? 0 : 900 * this.lightT * this.lightT;
    }

    // Miss marks hold, then fade.
    for (const m of this.marks) {
      if (m.t <= 0) continue;
      m.t -= dt;
      const o = Math.min(1, m.t / 0.8);
      m.mats[0]!.opacity = 0.75 * o;
      m.mats[1]!.opacity = o;
      m.g.quaternion.copy(cam.quaternion);
      if (m.t <= 0) m.g.visible = false;
    }

    // The ghost runs ahead of the first stick by exactly one ball flight at the pull held now.
    const s0 = f.ghost > 0 ? this.world.sticks.find((s) => s.alive && !s.loose && !s.crate) : undefined;
    this.ghost.visible = !!s0;
    if (s0) {
      const p = stickAt(s0.th, s0.age + driveTime(f.pull ?? 1), pose);
      this.ghost.position.set(p.x, p.y, s0.z);
      this.ghost.quaternion.copy(cam.quaternion);
      const beat = this.reducedMotion ? 1 : 0.85 + 0.15 * Math.sin(this.time * 9);
      this.ghostMats[0]!.opacity = 0.6 * f.ghost;
      this.ghostMats[1]!.opacity = f.ghost * beat;
      this.ghost.visible = !p.down;
    }
  }

  private big(): number {
    return 1.3;
  }

  private alive(id: number): boolean {
    for (const s of this.world.sticks) if (s.id === id) return s.alive;
    return false;
  }

  /** Smoke off the fuse, drawing the arc, and sparks spitting from it. */
  private trail(s: Stick, v: StickView, dt: number): void {
    v.smoke -= dt;
    v.spark.getWorldPosition(tmpV);
    if (Math.random() < dt * 70) this.spark(tmpV.x, tmpV.y, tmpV.z, (Math.random() - 0.5) * 3, Math.random() * 2.5, (Math.random() - 0.5) * 3, 0.22 + Math.random() * 0.2, 0.05, 0xffd070, 9);
    if (v.smoke > 0) return;
    v.smoke = 0.028;
    this.puff(s.x, s.y, s.z - 0.2, 0, 0.12, 0, s.crate ? 2.2 : 1.5, s.crate ? 0.2 : 0.11, 0xf4efe2, 0xcfc8ba);
  }

  /** Screen height (CSS px) of a trap's arm, for the edge marker. */
  trapScreenY(side: -1 | 1): number {
    return this.r.project(side * this.range.trapX, ARM_Y, this.range.planeZ)?.y ?? this.r.height * 0.6;
  }

  dispose(): void {
    this.r.scene.remove(this.group);
    this.planks.dispose();
  }
}
