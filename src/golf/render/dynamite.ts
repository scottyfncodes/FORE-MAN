import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { board } from '../../foreman/render/range';
import { weld } from '../../foreman/render/weld';
import { ARM_Y, DYNAMITE_TUNING, REST_Y, zoneOf, type Grade, type Range, type Throw } from '../sim/dynamite';
import { FOUNDATION_TOP } from '../sim/house';
import { PartState } from '../sim/parts';
import type { SimEvent, Stick, WeakKind, WeakSpot, World } from '../sim/world';
import type { GolfRenderer } from './scene';
import { buildPuffs, scorchTexture, type Puffs } from './smoke';

/**
 * Everything Dynamite Golf adds to the picture: the launcher beside the golfer and the two traps
 * at the corners of the house, the sticks with their shadows on the lawn, the contact zone, the
 * arc a hit will fly, the weak points, the drive's tracer, the blasts and the mark a miss leaves.
 * It reads the simulation and never writes to it. All of it is pooled: nothing is allocated while
 * a round runs.
 */

const RED = 0xcf2a1b;
/** A stick with no fuse: the wrapper faded to a dead brown, so it reads as a dud before it lands. */
const DUD = 0x7d6a5c;
const PALE = 0xfff3d2;
const GLOW_MAX = 280;
const PUFF_MAX = 140;
const STREAK_MAX = 48;
const PRED_MAX = 80;
const STICKS = 9;
const GRADE_COLOR: Record<Grade, number> = { perfect: 0xffd24a, good: 0xfff3d2, sliced: 0xff8a4c };

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpQ2 = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const tmpC = new THREE.Color();
const tmpC2 = new THREE.Color();
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

const wood = (color: number): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color, roughness: 0.95 });

function box(w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  // Edges knocked off, so every corner catches a line of light.
  const b = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 1, Math.min(0.02, Math.min(w, h, d) * 0.25)), m);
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

/** Yellow and black, on the slant. */
function hazardTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 28;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = '#f2b705';
  g.fillRect(0, 0, 256, 28);
  g.fillStyle = '#1b1a18';
  for (let x = -28; x < 256; x += 32) {
    g.beginPath();
    g.moveTo(x, 28);
    g.lineTo(x + 16, 28);
    g.lineTo(x + 44, 0);
    g.lineTo(x + 28, 0);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A soft round glow: white in the middle, nothing at the rim. */
function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)');
  r.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/** The flash of a blast: a white heart, a wide soft glow and a few uneven spikes. */
function flareTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.translate(128, 128);
  const soft = g.createRadialGradient(0, 0, 0, 0, 0, 126);
  soft.addColorStop(0, 'rgba(255,255,255,1)');
  soft.addColorStop(0.2, 'rgba(255,255,255,0.85)');
  soft.addColorStop(0.45, 'rgba(255,255,255,0.24)');
  soft.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = soft;
  g.fillRect(-128, -128, 256, 256);
  for (let i = 0; i < 11; i++) {
    const a = (i / 11) * Math.PI * 2 + ((i * 7) % 5) * 0.09;
    const l = 70 + ((i * 37) % 56);
    const ray = g.createRadialGradient(0, 0, 10, 0, 0, l);
    ray.addColorStop(0, 'rgba(255,255,255,0.8)');
    ray.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = ray;
    g.beginPath();
    g.moveTo(Math.cos(a) * l, Math.sin(a) * l);
    g.lineTo(Math.cos(a + 1.57) * 9, Math.sin(a + 1.57) * 9);
    g.lineTo(Math.cos(a - 1.57) * 9, Math.sin(a - 1.57) * 9);
    g.fill();
  }
  return new THREE.CanvasTexture(c);
}

/**
 * The badge over a weak point: a dark disc with a hot rim and a pictogram drawn in the same stroke
 * as the crack on the wall. A cracked lintel, a gas tank, a support beam.
 */
function weakBadge(kind: WeakKind): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = 'rgba(28,18,12,0.88)';
  g.beginPath();
  g.arc(64, 64, 52, 0, Math.PI * 2);
  g.fill();
  g.lineWidth = 7;
  g.strokeStyle = '#ff9a3c';
  g.stroke();
  g.strokeStyle = '#ffe2a0';
  g.fillStyle = '#ffe2a0';
  g.lineWidth = 7;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  if (kind === 'crack') {
    g.moveTo(50, 28);
    g.lineTo(66, 50);
    g.lineTo(52, 64);
    g.lineTo(72, 82);
    g.lineTo(62, 100);
    g.moveTo(66, 50);
    g.lineTo(84, 46);
    g.stroke();
  } else if (kind === 'tank') {
    // A gas cylinder: domed shoulders, a band round the middle, a T-handled valve on top.
    g.lineWidth = 6;
    g.moveTo(47, 100);
    g.lineTo(47, 60);
    g.quadraticCurveTo(47, 44, 64, 44);
    g.quadraticCurveTo(81, 44, 81, 60);
    g.lineTo(81, 100);
    g.closePath();
    g.stroke();
    g.beginPath();
    g.moveTo(47, 72);
    g.lineTo(81, 72);
    g.moveTo(64, 44);
    g.lineTo(64, 32);
    g.moveTo(54, 30);
    g.lineTo(74, 30);
    g.stroke();
  } else {
    g.lineWidth = 7;
    g.moveTo(40, 36);
    g.lineTo(88, 36);
    g.moveTo(40, 92);
    g.lineTo(88, 92);
    g.moveTo(64, 36);
    g.lineTo(64, 92);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Glowing cracks across a patch of wall, branching from the middle. */
function crackTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 192;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  let seed = 7;
  const rnd = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const branch = (x: number, y: number, a: number, len: number, w: number, depth: number): void => {
    let px = x;
    let py = y;
    g.lineWidth = w;
    g.beginPath();
    g.moveTo(px, py);
    for (let i = 0; i < 6; i++) {
      a += (rnd() - 0.5) * 0.9;
      px += Math.cos(a) * (len / 6);
      py += Math.sin(a) * (len / 6);
      g.lineTo(px, py);
      if (depth > 0 && rnd() < 0.3) {
        g.stroke();
        branch(px, py, a + (rnd() < 0.5 ? -1 : 1) * (0.6 + rnd() * 0.5), len * 0.45, w * 0.6, depth - 1);
        g.lineWidth = w;
        g.beginPath();
        g.moveTo(px, py);
      }
    }
    g.stroke();
  };
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.shadowColor = '#ff7a1a';
  g.shadowBlur = 10;
  g.strokeStyle = '#ffb347';
  for (let i = 0; i < 5; i++) branch(128, 96, (i / 5) * Math.PI * 2 + rnd() * 0.5, 70 + rnd() * 40, 5, 2);
  g.shadowBlur = 0;
  g.strokeStyle = '#fff1c4';
  seed = 7;
  for (let i = 0; i < 5; i++) branch(128, 96, (i / 5) * Math.PI * 2 + rnd() * 0.5, 70 + rnd() * 40, 1.8, 2);
  return new THREE.CanvasTexture(c);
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
 * A trap house at a corner of the house, for the crossing tosses late in the street: a low shed
 * of weathered boards under a sheet of rusty tin, a hand-painted sign, a spring arm on top and a red
 * flag that goes up when it is about to throw.
 */
function buildTrap(side: -1 | 1, planks: THREE.Texture, bundle: () => THREE.Group): Trap {
  const g = new THREE.Group();
  const boards = new THREE.MeshStandardMaterial({ map: planks, roughness: 0.95 });
  const dark = wood(0x4f4033);
  const tin = new THREE.MeshStandardMaterial({ color: 0x8f7767, roughness: 0.7, metalness: 0.35 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x8d8f8c, roughness: 0.5, metalness: 0.45 });
  g.add(box(1.7, 1.0, 1.3, boards, 0, 0.5, 0));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(box(0.11, 1.08, 0.11, dark, sx * 0.84, 0.54, sz * 0.64));
  g.add(box(1.84, 0.09, 1.44, dark, 0, 0.045, 0));
  const roof = box(2.0, 0.05, 1.6, tin, 0, 1.1, 0);
  roof.rotation.z = side * 0.16;
  g.add(roof);
  for (let i = -3; i <= 3; i++) {
    const rib = box(0.05, 0.035, 1.6, tin, i * 0.3, 1.125 + side * i * 0.3 * 0.16, 0);
    rib.rotation.z = side * 0.16;
    g.add(rib);
  }
  const sign = side < 0 ? board('TNT', 1.0, 0.5, '#f2b705', '#1b1a18') : board('KEEP BACK', 1.3, 0.42, '#efe8da', '#b23a2a');
  sign.position.set(side * 0.05, 0.56, 0.66);
  sign.rotation.z = side * 0.045;
  g.add(sign);
  const post = box(0.12, 0.62, 0.12, dark, 0, 1.36, 0);
  g.add(post);
  const arm = new THREE.Group();
  arm.position.set(0, 1.6, 0);
  arm.add(box(1.05, 0.06, 0.09, steel, 0.52, 0, 0), box(0.3, 0.05, 0.34, steel, 1.02, 0.05, 0), box(0.04, 0.16, 0.34, steel, 1.17, 0.1, 0));
  for (let i = 0; i < 4; i++) {
    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.022, 6, 14), steel);
    coil.position.set(0, 0, -0.09 + i * 0.06);
    arm.add(coil);
  }
  const load = bundle();
  load.scale.setScalar(0.92);
  load.position.set(1.0, 0.27, 0);
  load.visible = false;
  arm.add(load);
  g.add(arm);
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
  weld(g, [arm, flag]);
  weld(arm, [load]);
  return { group: g, arm, flag, cloth, load, side, cock: 0, fired: -1, calling: false };
}

interface Launcher {
  group: THREE.Group;
  arm: THREE.Group;
  load: THREE.Group;
  lamp: THREE.MeshStandardMaterial;
  halo: THREE.Sprite;
  cock: number;
  fired: number;
  /** Seconds into the tell, or -1. */
  tell: number;
  /** Seconds since a fake's clunk, or -1. */
  faked: number;
}

/**
 * The launcher beside the golfer: a squat olive steel box on a pallet, a hand-painted TNT board on
 * the side the camera sees, a spring arm that whips forward toward the house, an amber lamp on a
 * stalk that blinks the tell, and a crate of spare sticks beside it.
 */
function buildLauncher(planks: THREE.Texture, bundle: () => THREE.Group, glow: THREE.Texture): Launcher {
  const g = new THREE.Group();
  const olive = new THREE.MeshStandardMaterial({ color: 0x77834c, roughness: 0.5, metalness: 0.3 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x8d8f8c, roughness: 0.5, metalness: 0.45 });
  const boards = new THREE.MeshStandardMaterial({ map: planks, roughness: 0.95 });
  // The pallet, then the box on it.
  g.add(box(0.95, 0.12, 1.0, boards, 0, 0.06, 0));
  for (const x of [-0.38, 0, 0.38]) g.add(box(0.1, 0.1, 1.0, wood(0x5c4a38), x, 0.05, 0));
  g.add(box(0.7, 0.5, 0.82, olive, 0, 0.37, 0));
  g.add(box(0.76, 0.06, 0.88, olive, 0, 0.64, 0));
  // Corner straps with bolt heads, a hazard strip under the lid, a crank on the side and the cable to the battery.
  for (const x of [-0.35, 0.35]) for (const z of [-0.41, 0.41]) g.add(box(0.07, 0.5, 0.07, steel, x, 0.37, z));
  const hazard = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.07), new THREE.MeshStandardMaterial({ map: hazardTexture(), roughness: 0.8 }));
  hazard.position.set(0, 0.575, 0.414);
  g.add(hazard);
  const crank = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.035, 18).rotateZ(Math.PI / 2), steel);
  crank.position.set(-0.385, 0.4, 0.08);
  crank.castShadow = true;
  g.add(crank, box(0.03, 0.03, 0.2, steel, -0.41, 0.4, 0.16), box(0.12, 0.04, 0.04, wood(0xb23a2a), -0.46, 0.4, 0.25));
  const cable = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0.3, 0.2, 0.42), new THREE.Vector3(0.42, 0.06, 0.56), new THREE.Vector3(0.7, 0.03, 0.62), new THREE.Vector3(0.98, 0.1, 0.5)]), 14, 0.014, 5), new THREE.MeshStandardMaterial({ color: 0x1c1a19, roughness: 0.7 }));
  g.add(cable, box(0.26, 0.22, 0.18, new THREE.MeshStandardMaterial({ color: 0x33383c, roughness: 0.6 }), 1.0, 0.11, 0.46), box(0.05, 0.05, 0.05, wood(0xc9371f), 0.94, 0.24, 0.46), box(0.05, 0.05, 0.05, steel, 1.06, 0.24, 0.46));
  const tnt = board('TNT', 0.5, 0.26, '#f2b705', '#1b1a18');
  tnt.position.set(0, 0.39, 0.42);
  g.add(tnt);
  // The pivot block and the arm, built along +z. It stands upright at rest, winds back toward the
  // golfer on the tell, and whips over the top toward the house.
  g.add(box(0.2, 0.18, 0.2, steel, 0, 0.75, 0.02));
  const arm = new THREE.Group();
  arm.position.set(0, 0.82, 0.02);
  arm.add(box(0.07, 0.06, 0.62, steel, 0, 0, 0.31), box(0.36, 0.05, 0.3, steel, 0, 0.04, 0.62), box(0.36, 0.14, 0.04, steel, 0, 0.09, 0.77));
  for (let i = 0; i < 3; i++) {
    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.02, 6, 14), steel);
    coil.rotation.y = Math.PI / 2;
    coil.position.set(-0.07 + i * 0.07, 0, 0);
    arm.add(coil);
  }
  // Loaded across the cup, so from behind the golfer it reads as what it is: three sticks, side on.
  const load = bundle();
  load.scale.setScalar(0.55);
  load.position.set(0, 0.2, 0.64);
  load.visible = false;
  arm.add(load);
  g.add(arm);
  // The lamp on its stalk, at the back corner nearest the golfer.
  g.add(box(0.04, 0.62, 0.04, steel, -0.3, 0.95, 0.33));
  const lamp = new THREE.MeshStandardMaterial({ color: 0x5a3a14, emissive: 0xffa21f, emissiveIntensity: 0, roughness: 0.3 });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.075, 12, 8), lamp);
  bulb.position.set(-0.3, 1.3, 0.33);
  g.add(bulb, box(0.17, 0.03, 0.17, steel, -0.3, 1.39, 0.33));
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffb030, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
  halo.position.copy(bulb.position);
  halo.scale.setScalar(0.9);
  halo.renderOrder = 6;
  g.add(halo);
  // A crate of spares beside it, two bundles showing over the rim.
  const pine = new THREE.MeshStandardMaterial({ map: planks, color: 0xffdca4, roughness: 0.95 });
  const crate = new THREE.Group();
  crate.position.set(0.76, 0, 0.12);
  crate.rotation.y = -0.2;
  crate.add(box(0.54, 0.05, 0.44, pine, 0, 0.03, 0));
  for (const y of [0.1, 0.23, 0.33]) crate.add(box(0.56, 0.1, 0.03, pine, 0, y, 0.21), box(0.56, 0.1, 0.03, pine, 0, y, -0.21), box(0.03, 0.1, 0.42, pine, -0.27, y, 0), box(0.03, 0.1, 0.42, pine, 0.27, y, 0));
  g.add(crate);
  for (const k of [0, 1]) {
    const b = bundle();
    b.scale.setScalar(0.34);
    b.rotation.set(0, -0.2 + k * 0.25, 0.2 - k * 0.3);
    b.position.set(0.68 + k * 0.06, 0.4 + k * 0.03, 0.14 + k * 0.08);
    g.add(b);
  }
  weld(g, [arm]);
  weld(arm, [load]);
  return { group: g, arm, load, lamp, halo, cock: 0, fired: -1, tell: -1, faked: -1 };
}

/** Three sticks taped together, about a metre long, with a pale rim so it reads against any wall. */
function buildBundle(outline: THREE.Material, red = new THREE.MeshStandardMaterial({ color: RED, roughness: 0.55, emissive: 0x4a0a05 })): THREE.Group {
  const g = new THREE.Group();
  const cap = new THREE.MeshStandardMaterial({ color: 0xf0dfc0, roughness: 0.8 });
  const tape = new THREE.MeshStandardMaterial({ color: 0x241f1b, roughness: 0.9 });
  const L = 1.12;
  const R = 0.115;
  const offs: Array<[number, number]> = [[0.12, 0], [-0.07, 0.115], [-0.07, -0.115]];
  const stickGeo = new THREE.CylinderGeometry(R, R, L, 16);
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
  g.add(new THREE.Mesh(new THREE.BoxGeometry(S + 0.26, S + 0.26, S + 0.26), outline));
  return g;
}

interface StickView {
  group: THREE.Group;
  spark: THREE.Mesh;
  red: THREE.MeshStandardMaterial | null;
  shadow: THREE.Mesh;
  id: number;
  spin: number;
  roll: number;
  smoke: number;
  crate: boolean;
}

interface WeakView {
  spot: WeakSpot;
  group: THREE.Group;
  halo: THREE.Sprite;
  badge: THREE.Sprite;
  decal: THREE.Mesh | null;
  pin: THREE.Group | null;
  phase: number;
}

export interface DynamiteFrame {
  /** The sim is held for a hit-stop: nothing here should advance but the flash. */
  frozen: boolean;
}

/** What the play screen hands over after a hit: the arc the stick will fly, and how clean the hit was. */
export interface ArcView {
  pts: number[];
  end: { x: number; y: number; z: number };
  grade: Grade;
}

export class DynamiteView {
  readonly group = new THREE.Group();
  private r: GolfRenderer;
  private world: World;
  private range: Range;
  private traps: Trap[] = [];
  private launcher: Launcher;
  private sticks: StickView[] = [];
  private crate: StickView;
  private outline = new THREE.MeshBasicMaterial({ color: PALE, side: THREE.BackSide });
  private planks = plankTexture();
  private glowTex = glowTexture();
  private crackTex = crackTexture();
  private flareTex = flareTexture();
  private badges: Record<WeakKind, THREE.CanvasTexture> = { crack: weakBadge('crack'), tank: weakBadge('tank'), beam: weakBadge('beam') };
  private shadowGeo = new THREE.CircleGeometry(0.5, 24).rotateX(-Math.PI / 2);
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
  private puffs: Puffs;
  private pk = new Float32Array(PUFF_MAX * 2);
  private scorches: THREE.Mesh[] = [];
  private scorchAt = 0;
  private scorchTex = scorchTexture();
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
  private flashStick: THREE.Group;
  private flashT = 0;
  // The contact zone: a ring on the lawn, a plumb line up from it, and a ring in the air.
  private zone: THREE.Group;
  private zoneGround: THREE.Mesh;
  private zoneFill: THREE.Mesh;
  private zoneAir: THREE.Group;
  private zonePlumb: THREE.Mesh;
  private zoneMats: THREE.MeshBasicMaterial[] = [];
  private zoneTh: Throw | null = null;
  private zoneFade = 0;
  private zoneOn = false;
  // The arc a hit will fly, dashed, and where it ends.
  private arc: THREE.InstancedMesh;
  private arcMat: THREE.MeshBasicMaterial;
  private arcEnd: THREE.Group;
  private arcEndMats: THREE.MeshBasicMaterial[] = [];
  private arcT = 0;
  private arcGrow = 0;
  private arcPts: number[] = [];
  private weak: WeakView[] = [];
  private time = 0;

  reducedMotion = false;

  /** `bare`: only the blasts and the tracer, for placed shots (no launcher, no traps). */
  constructor(r: GolfRenderer, world: World, range: Range, private readonly bare = false) {
    this.r = r;
    this.world = world;
    this.range = range;
    this.reducedMotion = r.reducedMotion;
    for (const side of [-1, 1] as const) {
      const t = buildTrap(side, this.planks, () => buildBundle(this.outline));
      this.traps.push(t);
      this.group.add(t.group);
    }
    this.launcher = buildLauncher(this.planks, () => buildBundle(this.outline), this.glowTex);
    this.group.add(this.launcher.group);
    for (let i = 0; i < STICKS; i++) {
      const red = new THREE.MeshStandardMaterial({ color: RED, roughness: 0.55, emissive: 0x4a0a05 });
      this.sticks.push(this.stickView(buildBundle(this.outline, red), false, red));
    }
    this.crate = this.stickView(buildCrate(this.outline), true, null);

    const glowMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    this.glow = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), glowMat, GLOW_MAX);
    this.puffs = buildPuffs(PUFF_MAX);
    r.fx.shareLight(this.puffs);
    const streakMat = new THREE.MeshBasicMaterial({ color: 0xfffbe6, transparent: true, opacity: 0.95, depthWrite: false });
    this.streak = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), streakMat, STREAK_MAX);
    this.arcMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthTest: false, depthWrite: false });
    this.arc = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), this.arcMat, PRED_MAX);
    for (const m of [this.glow, this.puffs.mesh, this.streak, this.arc]) {
      m.count = 0;
      m.frustumCulled = false;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(m);
    }
    this.puffs.mesh.renderOrder = 3;
    this.glow.renderOrder = 4;
    this.streak.renderOrder = 4;
    this.arc.renderOrder = 9;
    for (let i = 0; i < 4; i++) {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(5, 5), new THREE.MeshBasicMaterial({ map: this.flareTex, color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      mesh.visible = false;
      mesh.renderOrder = 5;
      this.group.add(mesh);
      this.cores.push({ mesh, t: 0, total: 1, r: 1 });
    }
    const burn = new THREE.MeshBasicMaterial({ map: this.scorchTex, transparent: true, depthWrite: false });
    const flat = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    for (let i = 0; i < 5; i++) {
      const mesh = new THREE.Mesh(flat, burn);
      mesh.visible = false;
      this.group.add(mesh);
      this.scorches.push(mesh);
    }
    // One light, always in the scene at zero, so a blast never costs a shader rebuild.
    this.light = new THREE.PointLight(0xffb060, 0, 30, 1.6);
    this.group.add(this.light);

    // The mark a miss leaves: a pale ring with a dark rim, where the ball went through.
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

    // The contact zone. Unit size: scaled to the toss's ring each throw.
    const zmat = (color: number, opacity: number, depthTest = true): THREE.MeshBasicMaterial => {
      const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest, depthWrite: false, side: THREE.DoubleSide });
      this.zoneMats.push(m);
      return m;
    };
    this.zone = new THREE.Group();
    this.zoneGround = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48).rotateX(-Math.PI / 2), zmat(PALE, 0.8));
    this.zoneGround.renderOrder = 2;
    const groundRim = new THREE.Mesh(new THREE.RingGeometry(0.86, 1.04, 48).rotateX(-Math.PI / 2), zmat(0x2a2018, 0.35));
    groundRim.renderOrder = 1;
    this.zoneFill = new THREE.Mesh(new THREE.CircleGeometry(0.9, 40).rotateX(-Math.PI / 2), zmat(0xffd24a, 0));
    this.zoneFill.renderOrder = 2;
    this.zonePlumb = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1, 0.03), zmat(PALE, 0.4));
    this.zoneAir = new THREE.Group();
    const airRim = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 40), zmat(0x2a2018, 0.4, false));
    const airRing = new THREE.Mesh(new THREE.RingGeometry(0.53, 0.59, 40), zmat(PALE, 0.7, false));
    airRim.renderOrder = 7;
    airRing.renderOrder = 8;
    this.zoneAir.add(airRim, airRing);
    this.zone.add(groundRim, this.zoneGround, this.zoneFill, this.zonePlumb, this.zoneAir);
    this.zone.visible = false;
    this.group.add(this.zone);

    // The arc's end: a ring and a cross where it will go off.
    this.arcEnd = new THREE.Group();
    const em = (c: number): THREE.MeshBasicMaterial => {
      const m = new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0, depthTest: false, depthWrite: false });
      this.arcEndMats.push(m);
      return m;
    };
    const endRing = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.52, 32), em(0xffffff));
    const c1 = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.07), em(0xffffff));
    c1.rotation.z = Math.PI / 4;
    const c2 = c1.clone();
    c2.rotation.z = -Math.PI / 4;
    for (const m of [endRing, c1, c2]) m.renderOrder = 10;
    this.arcEnd.add(endRing, c1, c2);
    this.arcEnd.visible = false;
    this.group.add(this.arcEnd);

    if (bare) for (const g of [this.launcher.group, ...this.traps.map((t) => t.group)]) g.visible = false;
    r.reflectSky(this.group);
    r.scene.add(this.group);
    this.load(world, range);
  }

  private stickView(group: THREE.Group, crate: boolean, red: THREE.MeshStandardMaterial | null): StickView {
    const spark = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.1), new THREE.MeshBasicMaterial({ map: this.flareTex, color: 0xffd98a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    spark.position.set(crate ? 0.75 : 0.78, crate ? 0.85 : 0.33, 0);
    spark.renderOrder = 5;
    group.add(spark);
    group.visible = false;
    this.group.add(group);
    const shadow = new THREE.Mesh(this.shadowGeo, new THREE.MeshBasicMaterial({ color: 0x14100c, transparent: true, opacity: 0, depthWrite: false }));
    shadow.renderOrder = 1;
    shadow.visible = false;
    this.group.add(shadow);
    return { group, spark, red, shadow, id: -1, spin: 0, roll: 0, smoke: 0, crate };
  }

  /** A new round (or a retry): same pieces, new world. */
  load(world: World, range: Range): void {
    this.world = world;
    this.range = range;
    // The golfer's bag (the range is rebuilt with each house) stands where the launcher goes: here
    // it waits on the golfer's other side.
    const bag = this.r.scene.getObjectByName('range-bag');
    if (bag && !this.bare) {
      bag.position.set(range.tee.x - 2.3, 0, range.tee.z + 0.9);
      bag.rotation.z = 0.22;
    }
    for (const t of this.traps) {
      t.group.position.set(t.side * range.trapX, 0, range.planeZ);
      t.cock = 0;
      t.fired = -1;
      t.calling = false;
      t.load.visible = false;
    }
    const L = this.launcher;
    L.group.position.set(range.launcher.x, 0, range.launcher.z);
    L.cock = 0;
    L.fired = L.tell = L.faked = -1;
    L.load.visible = false;
    for (const s of [...this.sticks, this.crate]) {
      s.group.visible = false;
      s.shadow.visible = false;
      s.id = -1;
    }
    this.gn = this.pn = this.sn = 0;
    this.glow.count = this.puffs.mesh.count = this.streak.count = this.arc.count = 0;
    this.last.clear();
    for (const c of this.cores) c.mesh.visible = false;
    for (const m of this.marks) m.g.visible = false;
    for (const b of this.scorches) b.visible = false;
    this.light.intensity = 0;
    this.flashStick.visible = false;
    this.flashT = 0;
    this.zoneTh = null;
    this.zoneOn = false;
    this.zoneFade = 0;
    this.zone.visible = false;
    this.arcT = 0;
    this.arcEnd.visible = false;
    for (const w of this.weak) {
      this.group.remove(w.group);
      if (w.decal) this.group.remove(w.decal);
    }
    this.weak = world.weak.map((spot, i) => this.weakView(spot, i));
  }

  /** A weak point's marker: a soft glow and a badge seen through the walls, cracks on the wall for a lintel, a pin down to the floor for a deep one. */
  private weakView(spot: WeakSpot, i: number): WeakView {
    const g = new THREE.Group();
    g.position.set(spot.x, spot.y, spot.z);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: 0xff8a2a, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false }));
    halo.scale.setScalar(2.6);
    halo.renderOrder = 6;
    const badge = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.badges[spot.kind], transparent: true, depthTest: false, depthWrite: false }));
    badge.scale.setScalar(1.45);
    badge.renderOrder = 7;
    g.add(halo, badge);
    let decal: THREE.Mesh | null = null;
    if (spot.kind === 'crack') {
      decal = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.65), new THREE.MeshBasicMaterial({ map: this.crackTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 }));
      decal.position.set(spot.x, spot.y - 0.2, this.range.wallZ + 0.03);
      decal.renderOrder = 3;
      this.group.add(decal);
      // The badge stands just proud of the wall, above the crack.
      badge.position.set(0, 1.15, 0.2);
      halo.position.copy(badge.position);
    }
    let pin: THREE.Group | null = null;
    if (spot.depth > 0.15) {
      // How deep it sits: a faint line down to the floor and a ring on it, seen through the walls.
      pin = new THREE.Group();
      const h = Math.max(0.2, spot.y - FOUNDATION_TOP);
      const line = new THREE.Mesh(new THREE.BoxGeometry(0.035, h, 0.035), new THREE.MeshBasicMaterial({ color: 0xffb35a, transparent: true, opacity: 0.45, depthTest: false, depthWrite: false }));
      line.position.y = -h / 2;
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.55, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffb35a, transparent: true, opacity: 0.5, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
      ring.position.y = -h + 0.02;
      line.renderOrder = ring.renderOrder = 6;
      pin.add(line, ring);
      g.add(pin);
    }
    this.group.add(g);
    return { spot, group: g, halo, badge, decal, pin, phase: i * 1.7 };
  }

  /**
   * The tell for the next throw. From the launcher: the lamp blinks, the arm winds down, a stick
   * sits in the cup. From a trap (a crosser): the flag goes up and the arm cocks.
   */
  telegraph(launcher: boolean, side: -1 | 0 | 1, crate: boolean): void {
    if (launcher) {
      const L = this.launcher;
      L.tell = 0;
      L.fired = L.faked = -1;
      L.load.visible = !crate;
      return;
    }
    for (const t of this.traps) {
      if (side !== 0 && t.side !== side) continue;
      t.calling = true;
      t.fired = -1;
      t.load.visible = true;
    }
  }

  /** A fake: the arm jerks half way and stops dead, the lamp goes out. */
  fake(): void {
    const L = this.launcher;
    L.faked = 0;
    L.tell = -1;
  }

  /** The contact zone for a throw (shown through its tell and flight), or none. */
  setZone(th: Throw | null): void {
    this.zoneTh = th;
    this.zoneOn = !!th;
    if (!th) return;
    const z = zoneOf(th);
    this.zone.position.set(z.x, 0.03, z.z);
    for (const m of [this.zoneGround, this.zoneFill]) m.scale.setScalar(z.ring);
    this.zone.children[0]?.scale.setScalar(z.ring);
    this.zonePlumb.scale.set(1, Math.max(0.2, z.y - 0.62), 1);
    this.zonePlumb.position.y = (z.y - 0.62) / 2;
    this.zoneAir.position.set(0, z.y - 0.03, 0);
  }

  /** The swing is spent: the zone fades out. */
  swung(): void {
    this.zoneOn = false;
  }

  /** The arc a hit will fly, drawn at once and gone in a second; null clears it. */
  showArc(a: ArcView | null): void {
    if (!a || a.pts.length < 6) {
      this.arcT = 0;
      this.arc.count = 0;
      this.arcEnd.visible = false;
      return;
    }
    this.arcPts = a.pts;
    this.arcT = 1.05;
    this.arcGrow = 0;
    this.arcMat.color.setHex(GRADE_COLOR[a.grade]);
    for (const m of this.arcEndMats) m.color.setHex(GRADE_COLOR[a.grade]);
    this.arcEnd.position.set(a.end.x, a.end.y, a.end.z);
    this.arcEnd.visible = true;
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

  private puff(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, from: number, to: number, heat = 0): void {
    const k = this.pn < PUFF_MAX ? this.pn++ : Math.floor(Math.random() * PUFF_MAX);
    this.pp[k * 3] = x;
    this.pp[k * 3 + 1] = y;
    this.pp[k * 3 + 2] = z;
    this.pv[k * 3] = vx;
    this.pv[k * 3 + 1] = vy;
    this.pv[k * 3 + 2] = vz;
    this.pl[k] = this.pt[k] = life;
    this.pk[k * 2] = Math.random();
    this.pk[k * 2 + 1] = heat;
    this.ps[k] = size;
    tmpC.setHex(from);
    tmpC2.setHex(to);
    this.pc.set([tmpC.r, tmpC.g, tmpC.b, tmpC2.r, tmpC2.g, tmpC2.b], k * 6);
  }

  // --------------------------------------------------------------- events

  ingest(events: SimEvent[]): void {
    const fx = this.r.fx;
    for (const e of events) {
      if (e.t === 'toss') {
        if (e.launcher) {
          const L = this.launcher;
          L.tell = -1;
          L.faked = -1;
          L.fired = 0;
          L.load.visible = false;
          fx.puff(L.group.position.x, 0.9, L.group.position.z, 2, 0.45, 0.4);
        } else
          for (const t of this.traps) {
            if (t.side !== e.side) continue;
            t.calling = false;
            t.fired = 0;
            t.load.visible = false;
            fx.puff(t.group.position.x, 1.5, t.group.position.z, 3, 0.7, 0.5);
          }
      } else if (e.t === 'dud') {
        // Down on the lawn unhit: a thud and a puff of dust. A live one lies there, fuse out.
        fx.puff(e.x, 0.12, e.z, e.crate ? 8 : 4, e.crate ? 1.6 : 0.8, 0.45);
        fx.burst('dust', e.x, 0.1, e.z, e.crate ? 14 : 7, 2.2, 0.06);
        if (e.crate) fx.burst('wood', e.x, 0.3, e.z, 16, 3.5, 0.14);
      } else if (e.t === 'out') {
        // Left on the lawn and spent: the fuse dies in a little grey breath of smoke.
        for (let i = 0; i < 5; i++) this.puff(e.x + (Math.random() - 0.5) * 0.6, REST_Y + 0.2, e.z + (Math.random() - 0.5) * 0.4, (Math.random() - 0.5) * 0.4, 0.5 + Math.random() * 0.5, (Math.random() - 0.5) * 0.4, 1.1 + Math.random() * 0.6, 0.22, e.dud ? 0xa69f94 : 0xd8d1c4, 0x8f887d);
      } else if (e.t === 'fizzle') {
        // A dud driven into something: a dull pop of grey smoke, no fire.
        for (let i = 0; i < 8; i++) this.puff(e.x, e.y, e.z, (Math.random() - 0.5) * 1.6, Math.random() * 1.2 + 0.3, (Math.random() - 0.5) * 1.6, 1.4 + Math.random(), 0.35, 0xb9b2a6, 0x7c766e);
        fx.burst('paper', e.x, e.y, e.z, 8, 2.5, 0.09);
      } else if (e.t === 'punch') {
        // Through the wall: a spray of what it went through, out the far side and back at the camera.
        const p = this.world.parts[e.part];
        const kind = e.glass ? 'glass' : p?.mat === 'brick' || p?.mat === 'oldBrick' ? 'brick' : p?.kind === 'tile' ? 'tile' : p?.mat === 'plaster' ? 'dust' : 'wood';
        fx.burst(kind, e.x, e.y, e.z, e.glass ? 14 : 12, e.glass ? 5 : 4, e.glass ? 0.07 : 0.1, { x: 0, y: 0.3, z: 1 });
        if (!e.glass) fx.puff(e.x, e.y, e.z + 0.2, 2, 0.6, 0.3);
      } else if (e.t === 'weak') {
        fx.ring(e.x, e.y, e.z, 0, 1, 0, 3.4, 0xffb347, 0.7);
        fx.ring(e.x, e.y, e.z + 0.2, 0, 0, 1, 4.2, 0xfff3d2, 0.55);
        fx.burst('brick', e.x, e.y, e.z, 30, 9, 0.14);
        fx.shake = Math.min(1, fx.shake + 0.6);
      } else if (e.t === 'pass') this.mark(e.x, e.y, e.z);
      else if (e.t === 'blast' && (e.stick !== undefined || e.placed)) this.blast(e.x, e.y, e.z, e.r, e.grade ?? 'good', !!e.weak, !!e.inside);
      else if (e.t === 'bored') {
        const p = this.world.parts[e.part];
        fx.burst(e.glass ? 'glass' : p?.mat === 'plaster' ? 'dust' : p?.mat === 'brick' || p?.mat === 'oldBrick' ? 'brick' : 'wood', e.x, e.y, e.z, 14, 5, e.glass ? 0.07 : 0.1, { x: 0, y: 0.3, z: 1 });
      } else if (e.t === 'cut') {
        if (Math.random() < 0.5) this.spark(e.x, e.y, e.z + 0.2, e.dir * -3, 2 + Math.random() * 3, 3, 0.25, 0.07, 0xffd98a, 9);
        if (Math.random() < 0.12) fx.puff(e.x, e.y, e.z + 0.3, 1, 0.6, 0.3);
      }
    }
  }

  /**
   * Ball meets stick. Shown at once, before the stick flies: it goes white where it was hit and
   * throws a starburst. A perfect hit is a bigger, golden burst; a slice spits a few dull sparks.
   */
  contact(x: number, y: number, z: number, grade: Grade, crate: boolean, hold: number): void {
    const view = crate ? this.crate : this.sticks.find((s) => s.group.visible && s.id >= 0 && this.alive(s.id)) ?? this.sticks[0];
    if (hold > 0 && view && !crate) {
      this.flashStick.position.set(x, y, z);
      this.flashStick.quaternion.copy(view.group.quaternion);
      this.flashStick.scale.setScalar(1.12 * this.big());
      this.flashStick.visible = true;
      this.flashT = hold;
    }
    const n = grade === 'perfect' ? 30 : grade === 'good' ? 16 : 8;
    const color = grade === 'perfect' ? 0xffe28a : grade === 'good' ? 0xffffff : 0xffa060;
    const sp0 = grade === 'perfect' ? 12 : grade === 'good' ? 9 : 5;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.3;
      const sp = sp0 + Math.random() * sp0;
      this.spark(x, y, z, Math.cos(a) * sp, Math.sin(a) * sp, (Math.random() - 0.5) * 3 - (grade === 'perfect' ? 4 : 0), 0.16 + Math.random() * 0.12, grade === 'perfect' ? 0.12 : 0.09, i % 3 === 0 ? 0xffffff : color, 0);
    }
    const fx = this.r.fx;
    if (grade === 'perfect') {
      fx.ring(x, y, z, 0, 0, 1, 2.6, 0xfff3d2, 0.3);
      fx.ring(x, y, z, 0, 0, 1, 1.5, 0xffd24a, 0.22);
    } else if (grade === 'good') fx.ring(x, y, z, 0, 0, 1, 1.4, 0xfff3d2, 0.22);
    else fx.puff(x, y, z, 2, 0.5, 0.2);
  }

  /**
   * The blast: a white-hot core that goes yellow then orange, a shock ring, fire that cools to black
   * smoke and hangs, embers, shreds of red wrapper, and dust shaken off the roof above it. A weak
   * point going up is bigger still; inside, the fire comes out of every hole.
   */
  private blast(x: number, y: number, z: number, R: number, grade: Grade | 'lit' | 'crate', weak: boolean, inside: boolean): void {
    const fx = this.r.fx;
    const big = (grade === 'crate' ? 2 : grade === 'perfect' ? 1.25 : grade === 'sliced' ? 0.75 : 1) * (weak ? 1.35 : 1);
    const q = fx.quality;
    const core = this.cores.find((c) => c.t <= 0) ?? this.cores[0];
    if (core) {
      core.mesh.visible = true;
      core.mesh.position.set(x, y, z);
      core.t = core.total = this.reducedMotion ? 0.3 : 0.26 + 0.08 * big;
      core.r = R * 0.5;
    }
    this.light.position.set(x, y, z + (inside ? 0.5 : 1.5));
    this.light.distance = R * 5;
    this.lightT = 1;
    fx.ring(x, y, z + 0.1, 0, 0, 1, R * 1.25, 0xfff3d2, 0.42);
    fx.ring(x, y, z + 0.1, 0, 0, 1, R * 0.7, 0xffb347, 0.3);
    if (y < R) fx.ring(x, 0.06, z, 0, 1, 0, R * 1.5, 0xe9d3a8, 0.6);
    // Low enough over open ground, it burns the grass.
    if (y < R * 0.9 && z > 1.6) {
      const b = this.scorches[this.scorchAt++ % this.scorches.length];
      if (b) {
        b.position.set(x, 0.02 + (this.scorchAt % 5) * 0.002, z);
        b.rotation.y = Math.random() * 6;
        b.scale.setScalar(R * 1.7);
        b.visible = true;
      }
    }
    const n = Math.round((grade === 'crate' ? 44 : 22) * big * (0.6 + 0.4 * q));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const b = (Math.random() - 0.5) * Math.PI;
      const sp = (1.5 + Math.random() * 3.2) * big;
      const hot = i < n * 0.45;
      // Inside, the fire is pushed out toward the front, through the holes, at the camera.
      const out = inside ? 2.2 : 0;
      this.puff(
        x + Math.cos(a) * 0.3,
        y + Math.sin(b) * 0.3,
        z + Math.sin(a) * 0.3,
        Math.cos(a) * Math.cos(b) * sp + 0.5,
        Math.sin(b) * sp * 0.7 + 0.9,
        Math.sin(a) * Math.cos(b) * sp * 0.6 + out,
        hot ? 1.3 + Math.random() * 0.8 : 2.2 + Math.random() * 1.6,
        R * (hot ? 0.15 : 0.17) * (0.6 + Math.random() * 0.7),
        hot ? (Math.random() < 0.5 ? 0xffe08a : 0xff9a3c) : 0x6b4a36,
        hot ? 0x4a4038 : 0x352d27,
        hot ? 1 : 0,
      );
    }
    // Set off behind a wall, the fire comes out of it: tongues through the openings, gone in a moment.
    if (inside) {
      const jets = Math.round((this.reducedMotion ? 6 : 14) * big * (0.6 + 0.4 * q));
      for (let i = 0; i < jets; i++) {
        const side = (Math.random() - 0.5) * 2;
        const out = 2.5 + Math.random() * 6;
        this.puff(x + side * R * 0.35, Math.max(0.5, y + (Math.random() - 0.35) * R * 0.5), 0.5, side * 3.4 * big, 1 + Math.random() * 3, out, 0.75 + Math.random() * 0.8, R * (0.13 + Math.random() * 0.13), 0xff9a3c, 0x5a4b40, 1);
      }
    }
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
    const info = this.world.info;
    const shakes = grade === 'sliced' ? 3 : 6;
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
    const calm = this.reducedMotion;

    // Traps: cock while calling, whip through on the throw, settle.
    for (const t of this.traps) {
      if (t.calling) t.cock = Math.min(1, t.cock + dt / (DYNAMITE_TUNING.launcher.tell * 0.8));
      else if (t.fired >= 0) {
        t.fired += dt;
        t.cock = Math.max(0, t.cock - dt * 14);
        if (t.fired > 1.2) t.fired = -1;
      }
      const rest = 2.5;
      const cocked = 3.25;
      const thrown = 0.85;
      let a = rest + (cocked - rest) * t.cock;
      if (t.fired >= 0) {
        const k = Math.min(1, t.fired / 0.07);
        const ring = calm ? 0 : Math.sin(t.fired * 38) * 0.22 * Math.exp(-t.fired * 6);
        a = t.fired < 0.5 ? cocked + (thrown - cocked) * k + ring : thrown + (rest - thrown) * Math.min(1, (t.fired - 0.5) / 0.6);
      } else if (t.calling && !calm) a += Math.sin(this.time * 46) * 0.012 * t.cock;
      t.arm.rotation.z = t.side < 0 ? a : Math.PI - a;
      t.arm.scale.y = t.side < 0 ? 1 : -1;
      const target = t.side * 1.9 * (t.calling ? 0 : 1);
      t.flag.rotation.z += (target - t.flag.rotation.z) * Math.min(1, dt * 14);
      t.cloth.rotation.y = calm ? 0 : Math.sin(this.time * 9 + t.side) * 0.35;
    }

    // The launcher: the tell winds the arm down while the lamp blinks twice, then holds; the throw
    // whips it forward and up; a fake jerks it half way and stops it dead.
    const L = this.launcher;
    const tellT = DYNAMITE_TUNING.launcher.tell;
    let lamp = 0;
    if (L.tell >= 0) {
      L.tell += dt;
      L.cock = Math.min(1, L.tell / (tellT * 0.85));
      // Two blinks, then on: the third beat is the launch.
      const beat = L.tell / (tellT / 3);
      lamp = beat < 2 ? (beat % 1 < 0.55 ? 1 : 0.08) : 1;
    }
    const rest = 1.75;
    const cocked = -0.55;
    const thrown = 2.45;
    let a = rest + (cocked - rest) * L.cock;
    if (L.fired >= 0) {
      L.fired += dt;
      const k = Math.min(1, L.fired / 0.06);
      const ring = calm ? 0 : Math.sin(L.fired * 40) * 0.2 * Math.exp(-L.fired * 6);
      a = L.fired < 0.45 ? cocked + (thrown - cocked) * k + ring : thrown + (rest - thrown) * Math.min(1, (L.fired - 0.45) / 0.6);
      lamp = Math.max(0, 1 - L.fired * 3);
      if (L.fired > 1.1) {
        L.fired = -1;
        L.cock = 0;
      }
    } else if (L.faked >= 0) {
      L.faked += dt;
      const k = Math.min(1, L.faked / 0.05);
      const shudder = calm ? 0 : Math.sin(L.faked * 55) * 0.08 * Math.exp(-L.faked * 9);
      a = cocked + (0.6 - cocked) * k + shudder;
      lamp = 0;
    } else if (L.tell >= 0 && !calm) a += Math.sin(this.time * 50) * 0.015 * L.cock;
    L.arm.rotation.x = -a;
    L.lamp.emissiveIntensity = lamp * 2.4;
    (L.halo.material as THREE.SpriteMaterial).opacity = lamp * 0.85;

    // Sticks: wherever the sim says. Tossed, spinning in the plane of the screen; driven, nose
    // first along the line like a rocket; on the lawn, lying flat. Each with its shadow below it.
    const used = new Set<StickView>();
    for (const s of this.world.sticks) {
      if (!s.alive && !s.grounded) continue;
      const v = s.crate ? this.crate : (this.sticks.find((k) => k.id === s.id) ?? this.sticks.find((k) => !used.has(k) && (k.id < 0 || !this.shown(k.id))) ?? null);
      if (!v || used.has(v)) continue;
      if (v.id !== s.id) {
        v.id = s.id;
        v.spin = Math.random() * 6;
        v.roll = Math.random() * 6;
        v.smoke = 0;
        if (v.red) {
          v.red.color.setHex(s.dud ? DUD : RED);
          v.red.emissive.setHex(s.dud ? 0x000000 : 0x4a0a05);
        }
      }
      used.add(v);
      v.group.visible = true;
      v.group.position.set(s.x, s.y, s.z);
      v.group.scale.setScalar(s.crate ? 1 : this.big());
      const lit = !s.dud && (s.alive || s.grounded);
      if (s.grounded) {
        v.group.position.y = REST_Y + 0.05;
        v.group.quaternion.setFromAxisAngle(Y_AXIS, v.roll);
      } else if (s.driven && !s.crate) {
        v.roll += live * 26;
        tmpV.set(s.vx, s.vy, s.vz).normalize();
        tmpQ.setFromUnitVectors(X_AXIS, tmpV);
        tmpQ2.setFromAxisAngle(X_AXIS, v.roll);
        v.group.quaternion.copy(tmpQ).multiply(tmpQ2);
      } else {
        v.spin += live * (s.crate ? 1.6 : 8.5) * (s.vx >= 0 ? -1 : 1);
        if (s.crate) v.group.rotation.set(v.spin * 0.4, v.spin * 0.7, v.spin);
        else v.group.quaternion.setFromAxisAngle(Z_AXIS, v.spin);
      }
      v.spark.visible = lit;
      v.spark.scale.setScalar((0.75 + Math.random() * 0.6) * (s.fuse >= 0 || s.driven ? 1.7 : 1));
      // The spark faces the camera however the stick is turning.
      v.spark.quaternion.copy(v.group.quaternion).invert().multiply(cam.quaternion);
      if (live > 0 && lit) this.trail(s, v, live);
      // The shadow: right under it, darker and tighter the lower it is.
      const air = !s.grounded;
      v.shadow.visible = air;
      if (air) {
        const hgt = Math.max(0, s.y - REST_Y);
        v.shadow.position.set(s.x, 0.025, s.z);
        v.shadow.scale.setScalar((s.crate ? 1.9 : 1.25) * (0.75 + Math.min(1.2, hgt * 0.05)));
        (v.shadow.material as THREE.MeshBasicMaterial).opacity = 0.58 * Math.max(0.3, 1 - hgt / 14);
      }
    }
    for (const v of [...this.sticks, this.crate]) {
      if (used.has(v)) continue;
      v.group.visible = false;
      v.shadow.visible = false;
    }

    if (this.flashT > 0) {
      this.flashT -= dt;
      if (this.flashT <= 0) this.flashStick.visible = false;
    }

    // The contact zone: it lights as the right moment to swing comes and goes.
    this.zoneFade += ((this.zoneOn ? 1 : 0) - this.zoneFade) * Math.min(1, dt * (this.zoneOn ? 10 : 5));
    this.zone.visible = this.zoneFade > 0.02 && !!this.zoneTh;
    if (this.zone.visible && this.zoneTh) {
      const th = this.zoneTh;
      const stick = this.world.sticks.find((k) => k.th === th && k.alive && !k.driven);
      const S = DYNAMITE_TUNING.swing;
      const off = stick ? Math.abs(stick.age + S.drive - th.tStar) : Infinity;
      const near = Math.max(0, 1 - off / S.slice);
      const hot = off <= S.perfect ? 1 : 0;
      const pulse = calm ? 0 : Math.sin(this.time * 6) * 0.06;
      const k = this.zoneFade;
      const [rim, ground, fill, plumb, airRim, airRing] = this.zoneMats as [THREE.MeshBasicMaterial, THREE.MeshBasicMaterial, THREE.MeshBasicMaterial, THREE.MeshBasicMaterial, THREE.MeshBasicMaterial, THREE.MeshBasicMaterial];
      rim.opacity = 0.35 * k;
      ground.opacity = (0.62 + 0.38 * near + pulse) * k;
      ground.color.setHex(hot ? 0xffd24a : PALE);
      fill.opacity = (0.08 + 0.3 * near * near + 0.25 * hot) * k;
      plumb.opacity = 0.32 * k;
      airRim.opacity = 0.4 * k;
      airRing.opacity = (0.5 + 0.5 * near) * k;
      airRing.color.setHex(hot ? 0xffd24a : PALE);
      this.zoneAir.quaternion.copy(cam.quaternion);
      this.zoneAir.scale.setScalar(1 + 0.25 * near);
    }

    // The arc: drawn out from the contact in a tenth of a second, held, then faded.
    if (this.arcT > 0) {
      this.arcT -= dt;
      this.arcGrow = Math.min(1, this.arcGrow + dt / 0.09);
      const P = this.arcPts;
      const n = P.length / 3;
      const upto = Math.max(2, Math.floor(n * this.arcGrow));
      let k = 0;
      // Dashes: every other step of the path, a bar along it.
      for (let i = 0; i + 1 < upto && k < PRED_MAX; i += 2) {
        const ax = P[i * 3] as number;
        const ay = P[i * 3 + 1] as number;
        const az = P[i * 3 + 2] as number;
        const bx = P[i * 3 + 3] as number;
        const by = P[i * 3 + 4] as number;
        const bz = P[i * 3 + 5] as number;
        const len = Math.hypot(bx - ax, by - ay, bz - az);
        if (len < 1e-4) continue;
        tmpV.set((bx - ax) / len, (by - ay) / len, (bz - az) / len);
        tmpQ.setFromUnitVectors(Z_AXIS, tmpV);
        tmpM.compose(tmpV2.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), tmpQ, tmpS.set(0.15, 0.15, len * 0.9));
        this.arc.setMatrixAt(k++, tmpM);
      }
      this.arc.count = k;
      this.arc.instanceMatrix.needsUpdate = true;
      const o = Math.min(1, this.arcT / 0.35) * 0.92;
      this.arcMat.opacity = o;
      for (const m of this.arcEndMats) m.opacity = this.arcGrow >= 1 ? o : 0;
      this.arcEnd.quaternion.copy(cam.quaternion);
      this.arcEnd.scale.setScalar(1 + (calm ? 0 : Math.sin(this.time * 14) * 0.08));
      if (this.arcT <= 0) {
        this.arc.count = 0;
        this.arcEnd.visible = false;
      }
    }

    // Weak points: glowing and breathing until they go.
    for (const w of this.weak) {
      const p = this.world.parts[w.spot.part];
      const up = w.spot.alive && !!p && p.state === PartState.Intact;
      w.group.visible = up;
      if (w.decal) w.decal.visible = up;
      if (!up) continue;
      const b = calm ? 0.5 : 0.5 + 0.5 * Math.sin(this.time * 3.2 + w.phase);
      (w.halo.material as THREE.SpriteMaterial).opacity = 0.35 + 0.4 * b;
      w.halo.scale.setScalar(2.2 + 0.7 * b);
      w.badge.scale.setScalar(1.4 + 0.1 * b);
      if (w.decal) (w.decal.material as THREE.MeshBasicMaterial).opacity = 0.6 + 0.4 * b;
    }

    // The tracer: a bright segment for every stretch the drive covered this frame.
    for (const b of this.world.balls) if (b.def.plow) this.trace(b.id, b, b.alive, b.age > 0 ? { x: b.launchX, y: b.launchY, z: b.launchZ } : null);
    for (const s of this.world.slugs) this.trace(-s.id, s, s.alive && !s.ends.length, s);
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
      for (let ax = 0; ax < 3; ax++) {
        this.gv[o + ax] = (this.gv[o + ax] as number) * drag;
        this.gp[o + ax] = (this.gp[o + ax] as number) + (this.gv[o + ax] as number) * dt;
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
        this.pk.copyWithin(alive * 2, i * 2, i * 2 + 2);
        this.pt[alive] = this.pt[i] as number;
        this.ps[alive] = this.ps[i] as number;
      }
      this.pl[alive] = l;
      const o = alive * 3;
      const slow = 1 - Math.min(1, dt * 2.6);
      this.pv[o] = (this.pv[o] as number) * slow + 0.5 * dt;
      this.pv[o + 1] = (this.pv[o + 1] as number) * slow + 0.9 * dt;
      this.pv[o + 2] = (this.pv[o + 2] as number) * slow;
      for (let ax = 0; ax < 3; ax++) this.pp[o + ax] = (this.pp[o + ax] as number) + (this.pv[o + ax] as number) * dt;
      const age = 1 - l / (this.pt[alive] as number);
      const grow = Math.min(1, age * 5) * (1 + age * 0.9);
      const s = (this.ps[alive] as number) * grow;
      tmpM.makeScale(s, s, s);
      const heat = (this.pk[alive * 2 + 1] as number) * Math.max(0, 1 - age * 2.1);
      this.puffs.data.set([this.pk[alive * 2] as number, age, heat, 0.85 * Math.min(1, l / 0.9)], alive * 4);
      tmpM.setPosition(this.pp[o] as number, this.pp[o + 1] as number, this.pp[o + 2] as number);
      this.puffs.mesh.setMatrixAt(alive, tmpM);
      const c = alive * 6;
      const k = Math.min(1, age * 3.2);
      this.puffs.mesh.setColorAt(alive, tmpC.setRGB((this.pc[c] as number) + ((this.pc[c + 3] as number) - (this.pc[c] as number)) * k, (this.pc[c + 1] as number) + ((this.pc[c + 4] as number) - (this.pc[c + 1] as number)) * k, (this.pc[c + 2] as number) + ((this.pc[c + 5] as number) - (this.pc[c + 2] as number)) * k));
      alive++;
    }
    this.pn = alive;
    this.puffs.mesh.count = alive;
    this.puffs.mesh.instanceMatrix.needsUpdate = true;
    this.puffs.attr.needsUpdate = true;
    if (this.puffs.mesh.instanceColor) this.puffs.mesh.instanceColor.needsUpdate = true;

    for (const c of this.cores) {
      if (c.t <= 0) continue;
      c.t -= dt;
      const k = 1 - Math.max(0, c.t) / c.total;
      const mat = c.mesh.material as THREE.MeshBasicMaterial;
      if (k < 0.3) mat.color.setRGB(1, 1, 1 - k * 1.2);
      else mat.color.setRGB(1, 0.92 - (k - 0.3) * 0.75, 0.62 - (k - 0.3) * 0.85);
      mat.opacity = calm ? 0.55 * (1 - k) : 1 - k * k;
      c.mesh.scale.setScalar(c.r * (0.45 + 0.55 * Math.sqrt(k)));
      c.mesh.quaternion.copy(cam.quaternion);
      if (c.t <= 0) c.mesh.visible = false;
    }
    if (this.lightT > 0) {
      this.lightT = Math.max(0, this.lightT - dt * 3.4);
      this.light.intensity = calm ? 0 : 900 * this.lightT * this.lightT;
    }

    for (const m of this.marks) {
      if (m.t <= 0) continue;
      m.t -= dt;
      const o = Math.min(1, m.t / 0.8);
      m.mats[0]!.opacity = 0.75 * o;
      m.mats[1]!.opacity = o;
      m.g.quaternion.copy(cam.quaternion);
      if (m.t <= 0) m.g.visible = false;
    }
  }

  /** Adds the stretch a ball covered since the last frame to the tracer. `start` is where it was struck from, or null before it is. */
  private trace(id: number, at: { x: number; y: number; z: number }, alive: boolean, start: { x: number; y: number; z: number } | null): void {
    const was = this.last.get(id);
    if (!alive) {
      if (was) this.last.delete(id);
      return;
    }
    if (!start) return;
    const from = was ?? start;
    if (Math.hypot(at.x - from.x, at.y - from.y, at.z - from.z) > 0.05) {
      const k = this.sn < STREAK_MAX ? this.sn++ : 0;
      this.sa.set([from.x, from.y, from.z, at.x, at.y, at.z], k * 6);
      this.sl[k] = 1;
    }
    if (was) {
      was.x = at.x;
      was.y = at.y;
      was.z = at.z;
    } else this.last.set(id, { x: at.x, y: at.y, z: at.z });
  }

  private big(): number {
    return 1.3;
  }

  private alive(id: number): boolean {
    for (const s of this.world.sticks) if (s.id === id) return s.alive;
    return false;
  }

  /** The stick a view is showing is still on screen: in the air, or lying on the lawn. */
  private shown(id: number): boolean {
    for (const s of this.world.sticks) if (s.id === id) return s.alive || s.grounded;
    return false;
  }

  /** Smoke off the fuse, drawing the arc, and sparks spitting from it. Driven, it burns like a rocket. */
  private trail(s: Stick, v: StickView, dt: number): void {
    v.smoke -= dt;
    v.spark.getWorldPosition(tmpV);
    const hot = s.driven;
    if (Math.random() < dt * (hot ? 160 : 70)) {
      const k = hot ? -0.12 : 0;
      this.spark(tmpV.x, tmpV.y, tmpV.z, (Math.random() - 0.5) * 3 + s.vx * k, Math.random() * 2.5 + s.vy * k, (Math.random() - 0.5) * 3 + s.vz * k, 0.22 + Math.random() * 0.2, hot ? 0.07 : 0.05, hot ? 0xffb347 : 0xffd070, 9);
    }
    if (v.smoke > 0) return;
    v.smoke = hot ? 0.014 : s.grounded ? 0.12 : 0.04;
    if (hot) this.puff(s.x, s.y, s.z, 0, 0.2, 0, 0.9, 0.16, 0xffc766, 0x8a8277, 0.9);
    else this.puff(s.x, s.y, s.z + 0.15, 0, 0.12, 0, s.crate ? 2.2 : 1.2, s.crate ? 0.2 : 0.085, 0xf4efe2, 0xcfc8ba);
  }

  /** Screen height (CSS px) of a trap's arm, for the edge marker. */
  trapScreenY(side: -1 | 1): number {
    return this.r.project(side * this.range.trapX, ARM_Y, this.range.planeZ)?.y ?? this.r.height * 0.6;
  }

  /** Screen spot (CSS px) of the launcher's lamp, for the call. */
  launcherScreen(): { x: number; y: number } | null {
    const L = this.range.launcher;
    return this.r.project(L.x - 0.3, 1.3, L.z + 0.33);
  }

  dispose(): void {
    this.r.scene.remove(this.group);

    this.planks.dispose();
    this.glowTex.dispose();
    this.crackTex.dispose();
    this.flareTex.dispose();
    this.scorchTex.dispose();
    for (const t of Object.values(this.badges)) t.dispose();
  }
}
