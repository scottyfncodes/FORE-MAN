import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Mood } from './mood';
import { brushGeometry, buildGrass, buildGround, cactusGeometry, foliageMaterial, groundY, leafMass, mesaGeometry, ridgeGeometry, rockGeometry, yuccaGeometry, type Lot } from './nature';
import { seeded } from './noise';
import { shadowReach } from './shadow';
import { buildSky } from './sky';
import { weld } from './weld';

/**
 * The setting: a worn-out driving range somewhere west of anywhere, late in the day.
 * Hardpan and scrub out to the mesas, a row of telephone poles, a pump jack nodding on the
 * horizon, a windmill, an old pickup by the tee and range balls all over the place.
 * Everything here is scenery: nothing in it touches the simulation.
 */
export interface Range {
  group: THREE.Group;
  update(dt: number, t: number): void;
}

const mat = (color: number | string, rough = 0.95): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0 });

function box(w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, shadow = true): THREE.Mesh {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  b.position.set(x, y, z);
  b.castShadow = shadow;
  b.receiveShadow = shadow;
  return b;
}

/** Metres from the tee past which a small thing can be drawn plainly. */
const FAR = 45;

/** The stencil face the signs are painted in. Until it arrives they are set in the system's, then repainted. */
const stencil: Promise<unknown> = typeof document !== 'undefined' && document.fonts ? document.fonts.load('400 64px "Saira Stencil One"').catch(() => undefined) : Promise.resolve();

export function board(text: string, w: number, h: number, bg: string, fg: string): THREE.Mesh {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = Math.round((512 * h) / w);
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const tex = new THREE.CanvasTexture(c);
  const paint = (): void => {
    const W = c.width;
    const H = c.height;
    const rnd = seeded(text.length * 97 + 3);
    g.fillStyle = bg;
    g.fillRect(0, 0, W, H);
    // Three planks, sun-bleached unevenly.
    for (let i = 0; i < 3; i++) {
      g.fillStyle = `rgba(90,60,30,${(0.03 + rnd() * 0.09).toFixed(3)})`;
      g.fillRect(0, (i * H) / 3, W, H / 3);
    }
    for (let i = 0; i < 60; i++) {
      g.fillStyle = rnd() < 0.6 ? 'rgba(255,255,255,0.06)' : 'rgba(80,50,25,0.07)';
      g.fillRect(rnd() * W, rnd() * H, 30 + rnd() * 160, 1 + rnd() * 3);
    }
    g.strokeStyle = fg;
    g.lineWidth = H * 0.035;
    g.strokeRect(H * 0.07, H * 0.07, W - H * 0.14, H - H * 0.14);
    g.fillStyle = fg;
    g.font = `400 ${Math.round(H * 0.62)}px "Saira Stencil One", "Barlow Condensed", Impact, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, W / 2, H * 0.54, W * 0.84);
    // Paint gone where the weather gets at it: chips down to the wood, and rust under the nails.
    for (let i = 0; i < 46; i++) {
      const edge = rnd() < 0.6;
      const x = edge ? (rnd() < 0.5 ? rnd() * W * 0.08 : W - rnd() * W * 0.08) : rnd() * W;
      g.fillStyle = 'rgba(116,84,54,0.75)';
      g.beginPath();
      g.ellipse(x, rnd() * H, 1 + rnd() * 7, 1 + rnd() * 3, rnd() * 0.5, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = 'rgba(40,26,16,0.55)';
    for (let i = 1; i < 3; i++) g.fillRect(0, (i * H) / 3 - 1, W, 2.5);
    for (const x of [W * 0.14, W * 0.86]) {
      const drip = g.createLinearGradient(0, H * 0.14, 0, H * 0.7);
      drip.addColorStop(0, 'rgba(130,62,24,0.6)');
      drip.addColorStop(1, 'rgba(130,62,24,0)');
      g.fillStyle = drip;
      g.fillRect(x - 3, H * 0.14, 6, H * 0.56);
    }
    tex.needsUpdate = true;
  };
  paint();
  void stencil.then(paint);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  // Two draws a board: the raw edges and back, then the painted face (the box's fifth side, moved to the end).
  const geo = new THREE.BoxGeometry(w, h, 0.05);
  const idx = Array.from((geo.index as THREE.BufferAttribute).array);
  geo.setIndex([...idx.slice(0, 24), ...idx.slice(30), ...idx.slice(24, 30)]);
  geo.clearGroups();
  geo.addGroup(0, 30, 0);
  geo.addGroup(30, 6, 1);
  const m = new THREE.Mesh(geo, [SIGN_EDGE, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 })]);
  m.castShadow = true;
  return m;
}

const SIGN_EDGE = new THREE.MeshStandardMaterial({ color: 0x7a5a3c, roughness: 0.95 });

/** A signboard on two legs. */
function sign(text: string, w: number, h: number, bg: string, fg: string, leg: number): THREE.Group {
  const g = new THREE.Group();
  const wood = mat(0x7a5a3c);
  g.add(box(0.09, leg + h, 0.09, wood, -w * 0.36, (leg + h) / 2, -0.06), box(0.09, leg + h, 0.09, wood, w * 0.36, (leg + h) / 2, -0.06));
  const b = board(text, w, h, bg, fg);
  b.position.set(0, leg + h / 2, 0);
  g.add(b);
  return g;
}

/** A shape cut in the x-y plane and given thickness along z, centred, with its edges knocked off. */
function slab(pts: Array<[number, number]>, depth: number, bevel: number): THREE.ExtrudeGeometry {
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))), { depth: depth - bevel * 2, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 6 });
  g.translate(0, 0, -depth / 2 + bevel);
  return g;
}

/** The truck he drove in on: a long-nosed step-side, teal where the sun has not got to it. */
function pickup(): THREE.Group {
  const g = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color: 0x4f928c, roughness: 0.42, metalness: 0.25 });
  const faded = new THREE.MeshStandardMaterial({ color: 0x8fb5a6, roughness: 0.6, metalness: 0.2 });
  const rust = mat(0x8a5030);
  const dark = mat(0x1d1f22, 0.85);
  const glass = new THREE.MeshStandardMaterial({ color: 0x6f8f98, roughness: 0.12, metalness: 0.35 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xd7dadb, roughness: 0.25, metalness: 0.9 });
  const put = (geo: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh => {
    const o = new THREE.Mesh(geo, m);
    o.position.set(x, y, z);
    o.castShadow = o.receiveShadow = true;
    g.add(o);
    return o;
  };
  // Bonnet and cab in one side profile; the bed is its own box behind.
  put(slab([[-0.55, 0.5], [2.32, 0.5], [2.36, 0.98], [2.2, 1.14], [1.18, 1.22], [0.98, 1.24], [-0.55, 1.24]], 1.5, 0.07), paint);
  put(slab([[-0.52, 1.2], [1.0, 1.2], [0.62, 1.82], [0.5, 1.9], [-0.32, 1.92], [-0.46, 1.84]], 1.42, 0.07), faded);
  put(slab([[-0.36, 1.27], [0.82, 1.27], [0.52, 1.76], [-0.34, 1.77]], 1.46, 0.01), glass);
  const shield = put(new THREE.BoxGeometry(0.02, 0.56, 1.2), glass, 0.86, 1.52, 0);
  shield.rotation.z = 0.56;
  put(new THREE.BoxGeometry(0.02, 0.4, 1.1), glass, -0.535, 1.55, 0);
  put(new THREE.BoxGeometry(1.84, 0.1, 1.5), dark, -1.45, 0.72, 0);
  for (const z of [-0.74, 0.74]) put(slab([[-2.36, 0.62], [-0.6, 0.62], [-0.6, 1.2], [-2.36, 1.2]], 0.08, 0.02), z < 0 ? paint : faded, 0, 0, z);
  put(new THREE.BoxGeometry(0.07, 0.56, 1.5), paint, -2.33, 0.92, 0);
  put(new THREE.BoxGeometry(0.05, 0.56, 1.5), rust, -0.62, 0.92, 0);
  // Fat round fenders over the wheels, a rust bloom on the doors.
  for (const x of [1.5, -1.5])
    for (const z of [-0.83, 0.83]) {
      put(new THREE.CylinderGeometry(0.56, 0.56, 0.28, 18, 1, false, Math.PI / 2, Math.PI).rotateX(Math.PI / 2), x < 0 && z > 0 ? rust : paint, x, 0.5, z);
      const w = put(new THREE.CylinderGeometry(0.4, 0.4, 0.26, 18), dark, x, 0.4, z + Math.sign(z) * 0.05);
      w.rotation.x = Math.PI / 2;
      const hub = put(new THREE.CylinderGeometry(0.17, 0.2, 0.28, 12), chrome, x, 0.4, z + Math.sign(z) * 0.06);
      hub.rotation.x = Math.PI / 2;
    }
  for (const z of [-0.74, 0.74]) put(new THREE.CircleGeometry(0.22, 14).rotateY(z < 0 ? Math.PI : 0), rust, 0.1, 0.72, z + Math.sign(z) * 0.018);
  put(new THREE.BoxGeometry(0.1, 0.16, 1.74), chrome, 2.44, 0.58, 0);
  put(new THREE.BoxGeometry(0.1, 0.16, 1.74), chrome, -2.42, 0.58, 0);
  put(new THREE.BoxGeometry(0.04, 0.26, 0.8), dark, 2.39, 0.86, 0);
  for (let i = 0; i < 4; i++) put(new THREE.BoxGeometry(0.05, 0.025, 0.8), chrome, 2.41, 0.77 + i * 0.065, 0);
  for (const z of [-0.58, 0.58]) {
    const l = put(new THREE.CylinderGeometry(0.12, 0.12, 0.08, 14), chrome, 2.38, 0.92, z);
    l.rotation.z = Math.PI / 2;
    const b = put(new THREE.CylinderGeometry(0.095, 0.095, 0.09, 14), mat(0xfff0cc, 0.2), 2.39, 0.92, z);
    b.rotation.z = Math.PI / 2;
  }
  // A cooler and a spare tyre in the bed.
  g.add(box(0.7, 0.4, 0.45, mat(0xc93d28, 0.55), -1.0, 0.98, 0.3), box(0.74, 0.07, 0.49, mat(0xf1ece0, 0.55), -1.0, 1.2, 0.3));
  const spare = put(new THREE.TorusGeometry(0.28, 0.12, 8, 18), dark, -1.85, 1.0, -0.25);
  spare.rotation.x = 1.2;
  return g;
}

function pumpJack(): { group: THREE.Group; beam: THREE.Group } {
  const g = new THREE.Group();
  const iron = new THREE.MeshStandardMaterial({ color: 0x57463d, roughness: 0.7 });
  const red = new THREE.MeshStandardMaterial({ color: 0x9c3f2b, roughness: 0.75 });
  g.add(box(7, 0.4, 2, iron, 0, 0.2, 0, false));
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      const leg = box(0.28, 5.2, 0.28, iron, -0.6 + x * 0.75, 2.7, z * 0.55, false);
      leg.rotation.z = x * 0.26;
      leg.rotation.x = -z * 0.12;
      g.add(leg);
    }
  g.add(box(1.5, 1.5, 1.3, red, -3.2, 1.0, 0, false));
  const beam = new THREE.Group();
  beam.position.set(-0.6, 5.2, 0);
  // The horse's head: a long arc of plate the cable rides on.
  const head = new THREE.Mesh(slab([[3.3, 0.6], [4.1, 0.75], [4.6, 0.1], [4.72, -0.8], [4.5, -1.7], [4.2, -1.6], [3.9, -0.5], [3.3, -0.35]], 0.55, 0), red);
  beam.add(box(7.4, 0.5, 0.45, iron, 0.2, 0, 0, false), head, box(1.6, 1.7, 0.9, iron, -3.1, -0.3, 0, false), box(0.05, 4.4, 0.05, iron, 4.6, -3.2, 0, false));
  g.add(beam);
  return { group: g, beam };
}

function windmill(): { group: THREE.Group; wheel: THREE.Group } {
  const g = new THREE.Group();
  const steel = mat(0x8d8f8c, 0.6);
  for (const [x, z] of [[-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9]]) {
    const leg = box(0.12, 9.2, 0.12, steel, x * 0.55, 4.5, z * 0.55, false);
    leg.rotation.z = -x * 0.1;
    leg.rotation.x = z * 0.1;
    g.add(leg);
  }
  for (const y of [2.2, 4.6, 7]) g.add(box(1.6 - y * 0.12, 0.08, 0.08, steel, 0, y, 0.5, false), box(1.6 - y * 0.12, 0.08, 0.08, steel, 0, y, -0.5, false));
  const wheel = new THREE.Group();
  wheel.position.set(0, 9.4, 0.5);
  for (let i = 0; i < 14; i++) {
    const blade = box(0.34, 1.5, 0.04, steel, 0, 0.95, 0, false);
    const arm = new THREE.Group();
    arm.rotation.z = (i / 14) * Math.PI * 2;
    blade.rotation.y = 0.5;
    arm.add(blade);
    wheel.add(arm);
  }
  g.add(wheel, box(1.6, 0.9, 0.06, steel, 0, 9.4, -0.9, false));
  return { group: g, wheel };
}

export function buildRange(info: { W: number; D: number; tee: { x: number; z: number }; paving: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }> }, mood: Mood, lowPower: boolean): Range {
  const width = info.W;
  const teeZ = info.tee.z;
  const group = new THREE.Group();
  const time = { value: 0 };
  const lot: Lot = { width, depth: info.D, teeZ, strip: Math.max(13, width / 2 + 8) };
  const rnd = seeded(23);
  const d = new THREE.Object3D();
  const col = new THREE.Color();

  /**
   * Many of one thing. Only what can reach the shadow map casts; what is a long way from the tee
   * can come from a plainer shape.
   */
  const reach = shadowReach(mood.sunAt);
  const spread = (geo: THREE.BufferGeometry, m: THREE.Material, at: Array<{ m: THREE.Matrix4; c: THREE.Color }>, receive: boolean, far?: THREE.BufferGeometry): void => {
    geo.computeBoundingSphere();
    const r = (geo.boundingSphere as THREE.Sphere).radius + (geo.boundingSphere as THREE.Sphere).center.length();
    const p = new THREE.Vector3();
    const casting: typeof at = [];
    const near: typeof at = [];
    const off: typeof at = [];
    for (const o of at) {
      p.setFromMatrixPosition(o.m);
      (reach(p.x, p.y, p.z, r * o.m.getMaxScaleOnAxis()) ? casting : far && Math.hypot(p.x, p.z - teeZ) > FAR ? off : near).push(o);
    }
    for (const [set, g, casts] of [[casting, geo, true], [near, geo, false], [off, far ?? geo, false]] as const) {
      if (!set.length) continue;
      const mesh = new THREE.InstancedMesh(g, m, set.length);
      set.forEach((o, i) => (mesh.setMatrixAt(i, o.m), mesh.setColorAt(i, o.c)));
      mesh.castShadow = casts;
      mesh.receiveShadow = receive;
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
  };

  const sky = buildSky(mood);
  group.add(sky.mesh, buildGround(lot));

  // Two ranges of paper hills, each a step closer to the colour of the air, then the mesas in front.
  for (const [seed, r, hgt, k] of [[3, 1000, 74, 0.72], [8, 860, 46, 0.5]] as const) {
    const m = new THREE.Mesh(ridgeGeometry(seed, r, hgt), new THREE.MeshBasicMaterial({ color: col.set(mood.fillGround).lerp(new THREE.Color(mood.mid), 0.45).lerp(new THREE.Color(mood.haze), k).getHex(), side: THREE.DoubleSide, fog: false }));
    m.renderOrder = -9;
    group.add(m);
  }
  const rock = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  for (const [seed, x, z, rx, rz, hgt] of [
    [1, 118, -330, 74, 46, 62],
    [2, -92, -390, 60, 40, 48],
    [3, -205, -290, 66, 44, 54],
    [4, 34, -455, 50, 34, 58],
    [5, 285, -300, 90, 50, 58],
    [6, -34, -290, 13, 11, 34],
    [7, -350, -250, 90, 60, 50],
    [8, 206, -230, 16, 13, 36],
  ] as const) {
    const m = new THREE.Mesh(mesaGeometry(seed, rx, rz, hgt), rock);
    m.position.set(x, -3, z);
    m.rotation.y = seed;
    group.add(m);
  }

  // The path to the front door: poured slabs, settled every which way.
  const slabs: Array<[number, number, number, number]> = [];
  for (const p of info.paving) {
    const rows = Math.max(1, Math.round((p.maxZ - p.minZ) / 1.05));
    const len = (p.maxZ - p.minZ) / rows;
    for (let i = 0; i < rows; i++) {
      const cut = p.minX + (p.maxX - p.minX) * (0.36 + rnd() * 0.28);
      const z = p.minZ + (i + 0.5) * len;
      slabs.push([(p.minX + cut) / 2, z, cut - p.minX - 0.06, len - 0.06], [(cut + p.maxX) / 2, z, p.maxX - cut - 0.06, len - 0.06]);
    }
  }
  const stone = new THREE.InstancedMesh(new RoundedBoxGeometry(1, 0.07, 1, 1, 0.02), mat(0xffffff, 0.95), slabs.length);
  slabs.forEach(([x, z, w, l], i) => {
    d.position.set(x, 0.004 + rnd() * 0.014, z);
    d.rotation.set((rnd() - 0.5) * 0.012, (rnd() - 0.5) * 0.05, (rnd() - 0.5) * 0.012);
    d.scale.set(w, 1, l);
    d.updateMatrix();
    stone.setMatrixAt(i, d.matrix);
    stone.setColorAt(i, col.set(0xc9b69a).multiplyScalar(0.84 + rnd() * 0.28));
  });
  stone.receiveShadow = true;
  group.add(stone);
  d.rotation.set(0, 0, 0);
  d.scale.set(1, 1, 1);
  const paved = (x: number, z: number, m = 0.1): boolean => info.paving.some((p) => x > p.minX - m && x < p.maxX + m && z > p.minZ - m && z < p.maxZ + m);

  // Tee: a rubber mat in a timber frame, a wire bucket, the bag.
  const tx = -0.5;
  const matTop = new THREE.Mesh(new RoundedBoxGeometry(2.6, 0.06, 2.0, 2, 0.025), new THREE.MeshStandardMaterial({ map: matTexture(), roughness: 1 }));
  matTop.position.set(tx, 0.03, teeZ + 0.1);
  matTop.receiveShadow = true;
  const sleeper = mat(0x6b5138);
  group.add(matTop, box(2.86, 0.09, 0.12, sleeper, tx, 0.035, teeZ - 0.97), box(2.86, 0.09, 0.12, sleeper, tx, 0.035, teeZ + 1.17), box(0.12, 0.09, 2.02, sleeper, tx - 1.37, 0.035, teeZ + 0.1), box(0.12, 0.09, 2.02, sleeper, tx + 1.37, 0.035, teeZ + 0.1));
  const wire = new THREE.MeshStandardMaterial({ color: 0xb9bfc2, roughness: 0.35, metalness: 0.7 });
  const bucket = new THREE.Group();
  for (const [y, r] of [[0.03, 0.18], [0.12, 0.196], [0.21, 0.214], [0.34, 0.24]] as const) {
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(r, 0.009, 5, 22), wire);
    hoop.rotation.x = Math.PI / 2;
    hoop.position.y = y;
    bucket.add(hoop);
  }
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.33, 4), wire);
    rod.position.set(Math.cos(a) * 0.21, 0.185, Math.sin(a) * 0.21);
    rod.rotation.set(Math.sin(a) * 0.18, 0, -Math.cos(a) * 0.18);
    bucket.add(rod);
  }
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.009, 5, 18, Math.PI), wire);
  handle.position.y = 0.34;
  handle.rotation.x = 1.15;
  bucket.add(handle);
  bucket.position.set(0.95 + 0.3, 0.01, teeZ + 0.75);
  group.add(bucket);
  const balls: Array<{ m: THREE.Matrix4; c: THREE.Color }> = [];
  for (let i = 0; i < 26; i++) {
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(rnd()) * 0.15;
    d.position.set(bucket.position.x + Math.cos(a) * r, 0.08 + rnd() * 0.25, bucket.position.z + Math.sin(a) * r);
    d.updateMatrix();
    balls.push({ m: d.matrix.clone(), c: new THREE.Color(0xffffff) });
  }
  // A day's worth of range balls nobody has picked up, sunk in the dust and off the line of play.
  while (balls.length < 130) {
    const far = rnd();
    const x = (rnd() - 0.5) * (width + 24) * (0.6 + far);
    const z = teeZ - 4 - far * far * 60 - rnd() * 8;
    if ((Math.abs(x) < 2.6 && z > 3) || (z < 1.5 && z > -info.D - 1.5 && Math.abs(x) < width / 2 + 1.2)) continue;
    d.position.set(x, 0.035, z);
    d.updateMatrix();
    balls.push({ m: d.matrix.clone(), c: new THREE.Color(0xffffff).multiplyScalar(0.72 + rnd() * 0.28) });
  }
  spread(new THREE.SphereGeometry(0.055, 10, 7), mat(0xf4f1e4, 0.5), balls, false, new THREE.SphereGeometry(0.055, 6, 4));
  const bag = golfBag();
  bag.name = 'range-bag';
  bag.position.set(1.9, 0, teeZ + 1.3);
  bag.rotation.z = -0.22;
  group.add(bag);

  // The truck he drove in on, and the sign out front.
  const truck = pickup();
  truck.position.set(-width / 2 - 6.2, 0, teeZ - 5.5);
  truck.rotation.y = 0.5;
  group.add(truck);
  const front = sign('DRIVING RANGE', 4.6, 1.15, '#efe8da', '#b23a2a', 2.3);
  front.position.set(width / 2 + 6.5, 0, teeZ - 9);
  front.rotation.y = -0.45;
  group.add(front);
  const beer = sign('BUCKET $3', 2.2, 0.7, '#f2b705', '#1b1a18', 0.9);
  beer.position.set(width / 2 + 4.6, 0, teeZ - 2.5);
  beer.rotation.y = -0.6;
  group.add(beer);

  // Yardage boards, pacing off into the distance.
  [['50', -18], ['100', -52], ['150', -88], ['200', -126]].forEach(([label, z], i) => {
    const s = sign(label as string, 2.4 + i * 0.7, 1.2 + i * 0.35, '#efe8da', '#1b1a18', 1.2 + i * 0.5);
    const x = (i % 2 ? 1 : -1) * (width / 2 + 9 + i * 5);
    s.position.set(x, groundY(x, z as number), z as number);
    group.add(s);
  });

  // Telephone poles down the county road, the wire slung between them.
  const pole = mat(0x4b3a2c);
  const wires: number[] = [];
  let last: [number, number, number] | null = null;
  for (let i = 0; i < 9; i++) {
    const z = teeZ - 10 - i * 26;
    const x = width / 2 + 22 + i * 2.5;
    const y = groundY(x, z);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.17, 9.4, 7), pole);
    post.position.set(x, y + 4.5, z);
    post.rotation.z = (rnd() - 0.5) * 0.05;
    group.add(post, box(2.6, 0.16, 0.16, pole, x, y + 8.4, z, false), box(1.7, 0.14, 0.14, pole, x, y + 7.7, z, false));
    for (const off of [-1.15, 1.15]) {
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.22, 7), SIGN_CUP);
      cup.position.set(x + off, y + 8.58, z);
      group.add(cup);
    }
    if (last)
      for (const off of [-1.15, 1.15])
        for (let k = 0; k < 10; k++)
          for (const u of [k / 10, (k + 1) / 10]) wires.push(last[0] + (x - last[0]) * u + off, last[1] + (y - last[1]) * u + 8.68 - 4 * 1.1 * u * (1 - u), last[2] + (z - last[2]) * u);
    last = [x, y, z];
  }
  const line = new THREE.BufferGeometry();
  line.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3));
  group.add(new THREE.LineSegments(line, new THREE.LineBasicMaterial({ color: 0x2f2620, transparent: true, opacity: 0.75 })));

  // What grows: grass on the lot, mesquite, prickly pear and yucca off it, and rocks in among them.
  const { x: teeX } = info.tee;
  const onLot = (x: number, z: number): boolean =>
    paved(x, z) || (Math.abs(x - tx) < 1.65 && Math.abs(z - teeZ - 0.1) < 1.35) || (x > teeX && x < teeX + 3.4 && z > teeZ - 1.6 && z < teeZ + 2.2) || (Math.abs(x) < width / 2 + 0.3 && z < 1.1 && z > -info.D - 0.4) || Math.hypot(x - bag.position.x, z - bag.position.z) < 0.5;
  group.add(buildGrass(lot, time, lowPower ? 1500 : 2600, onLot));
  const scatter = (geo: THREE.BufferGeometry, m: THREE.Material, count: number, inner: number, outer: number, size: [number, number], sink: number, tone?: ((c: THREE.Color) => THREE.Color) | null, far?: THREE.BufferGeometry): void => {
    const at: Array<{ m: THREE.Matrix4; c: THREE.Color }> = [];
    for (let i = 0; i < count; i++) {
      const side = rnd() < 0.5 ? -1 : 1;
      const back = rnd() < 0.3;
      const x = back ? (rnd() - 0.5) * 150 : side * (width / 2 + inner + rnd() * rnd() * outer);
      const z = back ? -26 - rnd() * 170 : teeZ + 3 - rnd() * 150;
      const s = size[0] + rnd() * rnd() * (size[1] - size[0]);
      d.position.set(x, groundY(x, z) - sink * s, z);
      d.scale.set(s * (0.9 + rnd() * 0.4), s * (0.85 + rnd() * 0.3), s);
      d.rotation.set(0, rnd() * 6.3, 0);
      d.updateMatrix();
      col.set(0xffffff);
      at.push({ m: d.matrix.clone(), c: (tone ? tone(col) : col.multiplyScalar(0.85 + rnd() * 0.3)).clone() });
    }
    spread(geo, m, at, true, far);
  };
  const leaf = foliageMaterial(time, 0.03);
  const plant = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  const boulder = new THREE.MeshLambertMaterial({ color: 0xffffff });
  scatter(brushGeometry(17), leaf, 60, 11, 90, [0.8, 2.3], 0.05);
  scatter(brushGeometry(41), leaf, 50, 12, 90, [0.6, 1.8], 0.05);
  scatter(cactusGeometry(7), plant, 26, 9.5, 46, [0.9, 1.5], 0, null, cactusGeometry(7, true));
  scatter(yuccaGeometry(9), plant, 40, 9.5, 60, [0.8, 1.6], 0.1);
  scatter(rockGeometry(3), boulder, 60, 9, 90, [0.18, 1.5], 0.1, (c) => c.set(rnd() < 0.5 ? 0xc49368 : 0xa9795a).multiplyScalar(0.8 + rnd() * 0.4));
  d.scale.set(1, 1, 1);
  d.rotation.set(0, 0, 0);

  const jack = pumpJack();
  const jx = -width / 2 - 60;
  jack.group.position.set(jx, groundY(jx, -120), -120);
  jack.group.rotation.y = 0.5;
  jack.group.scale.setScalar(1.6);
  group.add(jack.group);
  const mill = windmill();
  mill.group.position.set(width / 2 + 34, groundY(width / 2 + 34, -62), -62);
  const tank = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 1.2, 20), new THREE.MeshStandardMaterial({ color: 0x9a9b96, roughness: 0.5 }));
  tank.position.set(width / 2 + 39, groundY(width / 2 + 39, -60) + 0.6, -60);
  group.add(mill.group, tank);

  // Tumbleweeds on the wind, and an armadillo with nowhere to be.
  const weedGeo = leafMass([{ x: 0, y: 0, z: 0, rx: 0.9, ry: 0.9, rz: 0.9 }], 210, 0.3, 0x5b4126, 0xc9a46a, 5, 0.09);
  const weedMat = foliageMaterial(time, 0);
  const weeds: { mesh: THREE.Mesh; speed: number; z: number; phase: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const mesh = new THREE.Mesh(weedGeo, weedMat);
    mesh.scale.setScalar(0.55 + i * 0.12);
    mesh.castShadow = true;
    group.add(mesh);
    weeds.push({ mesh, speed: 2.2 + i * 0.9, z: teeZ - 8 - i * 17, phase: i * 31 });
  }
  const dillo = armadillo();
  group.add(dillo);

  // Dust hanging in the light, close to the camera.
  const motes = new THREE.BufferGeometry();
  const M = lowPower ? 50 : 90;
  const mp = new Float32Array(M * 3);
  for (let i = 0; i < M; i++) mp.set([(rnd() - 0.5) * 26, 0.3 + rnd() * 7, teeZ + 4 - rnd() * 24], i * 3);
  motes.setAttribute('position', new THREE.BufferAttribute(mp, 3));
  const moteMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: time, uCol: { value: new THREE.Color(mood.glow) } },
    vertexShader: 'uniform float uTime; varying float vA; void main(){ vec3 p = position; float s = position.x * 3.7 + position.z; p.x = mod(p.x + 13.0 + uTime * (0.25 + 0.2 * fract(s)), 26.0) - 13.0; p.y += sin(uTime * 0.6 + s) * 0.3; vec4 m = modelViewMatrix * vec4(p, 1.0); vA = 0.16 + 0.16 * sin(uTime * 1.1 + s * 5.0); gl_PointSize = 34.0 / max(1.0, -m.z) + 1.0; gl_Position = projectionMatrix * m; }',
    fragmentShader: 'uniform vec3 uCol; varying float vA; void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; gl_FragColor = vec4(uCol, vA * (1.0 - smoothstep(0.2, 1.0, r))); }',
  });
  const dust = new THREE.Points(motes, moteMat);
  dust.frustumCulled = false;
  group.add(dust);

  // What stands still is joined up by material; what moves keeps its own joints.
  const movers = [bag, jack.beam, mill.wheel, dillo, ...weeds.map((w) => w.mesh)];
  weld(group, movers);
  for (const m of [bag, jack.beam, mill.wheel, dillo]) weld(m);

  const span = width + 70;
  return {
    group,
    update(_dt: number, t: number): void {
      time.value = t;
      sky.update(t);
      jack.beam.rotation.z = Math.sin(t * 0.9) * 0.22;
      mill.wheel.rotation.z = t * 1.7;
      for (const w of weeds) {
        const u = ((t * w.speed + w.phase) % span) / span;
        const r = w.mesh.scale.x * 0.9;
        w.mesh.position.set(-span / 2 + u * span, r + Math.abs(Math.sin(t * 2.4 + w.phase)) * 0.35, w.z);
        w.mesh.rotation.z = -t * w.speed * 1.4;
      }
      // The armadillo crosses in front of the tee, slowly, and comes back the other way.
      const lap = (t * 0.32) % (span * 2);
      const out = lap < span;
      dillo.position.set(out ? -span / 2 + lap : span / 2 - (lap - span), Math.abs(Math.sin(t * 9)) * 0.03, teeZ - 3.2);
      dillo.rotation.y = out ? 0 : Math.PI;
    },
  };
}

const SIGN_CUP = new THREE.MeshStandardMaterial({ color: 0x9fc4bb, roughness: 0.6 });

/** Hitting-mat turf: short green bristle, worn pale where a thousand clubs have come through. */
function matTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const rnd = seeded(19);
  g.fillStyle = '#3f7a4a';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = rnd() < 0.5 ? 'rgba(24,60,36,0.35)' : 'rgba(132,176,112,0.26)';
    g.fillRect(rnd() * 256, rnd() * 256, 1, 2 + rnd() * 2);
  }
  const wear = g.createRadialGradient(150, 110, 4, 150, 110, 62);
  wear.addColorStop(0, 'rgba(190,178,128,0.62)');
  wear.addColorStop(1, 'rgba(190,178,128,0)');
  g.fillStyle = wear;
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = 'rgba(240,234,214,0.6)';
  g.lineWidth = 3;
  g.strokeRect(12, 12, 232, 232);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function golfBag(): THREE.Group {
  const bag = new THREE.Group();
  const hide = new THREE.MeshStandardMaterial({ color: 0x7d342b, roughness: 0.6 });
  const trim = mat(0xd9c6a0, 0.7);
  const steel = new THREE.MeshStandardMaterial({ color: 0xc4c9cc, roughness: 0.3, metalness: 0.8 });
  const put = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
    const o = new THREE.Mesh(geo, m);
    o.position.set(x, y, z);
    o.castShadow = true;
    bag.add(o);
    return o;
  };
  put(new THREE.CylinderGeometry(0.17, 0.15, 0.95, 16), hide, 0, 0.5, 0);
  for (const y of [0.05, 0.62, 0.96]) put(new THREE.CylinderGeometry(0.178, 0.176, 0.06, 16), trim, 0, y, 0);
  put(new RoundedBoxGeometry(0.2, 0.34, 0.12, 2, 0.04), hide, 0.02, 0.36, 0.17);
  const strap = put(new THREE.TorusGeometry(0.27, 0.018, 5, 16, Math.PI), trim, -0.15, 0.6, 0);
  strap.rotation.z = Math.PI / 2;
  for (let i = 0; i < 5; i++) {
    const x = -0.09 + i * 0.045;
    const z = (i % 2) * 0.09 - 0.045;
    const h = 0.34 + (i % 3) * 0.08;
    put(new THREE.CylinderGeometry(0.008, 0.008, h, 5), steel, x, 0.96 + h / 2, z);
    if (i % 2) put(new THREE.SphereGeometry(0.055, 10, 8).scale(1.3, 0.8, 1), i === 1 ? mat(0xf2b705, 0.7) : mat(0x2c3a33, 0.7), x, 0.98 + h, z);
    else put(new RoundedBoxGeometry(0.09, 0.055, 0.02, 1, 0.008), steel, x + 0.025, 0.98 + h, z);
  }
  return bag;
}

function armadillo(): THREE.Group {
  const g = new THREE.Group();
  const hide = mat(0x9a8570, 0.75);
  const skin = mat(0xb39a86, 0.8);
  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.3, 18, 12).scale(1.5, 0.82, 0.9), hide);
  shell.position.y = 0.27;
  g.add(shell);
  // Bands round the middle.
  for (let i = -2; i <= 2; i++) {
    const r = 0.3 * Math.sqrt(1 - (i * 0.17) ** 2);
    const b = new THREE.Mesh(new THREE.TorusGeometry(r, 0.014, 5, 20).scale(0.9, 0.82, 1).rotateY(Math.PI / 2), mat(0x6f5d4e, 0.9));
    b.position.set(i * 0.076, 0.27, 0);
    g.add(b);
  }
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.36, 10).rotateZ(-Math.PI / 2), skin);
  head.position.set(0.54, 0.2, 0);
  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.5, 8).rotateZ(Math.PI / 2), skin);
  tail.position.set(-0.64, 0.17, 0);
  g.add(head, tail);
  for (const z of [-0.05, 0.05]) {
    const ear = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.12, 7), skin);
    ear.position.set(0.44, 0.33, z);
    g.add(ear);
  }
  for (const x of [-0.2, 0.22]) for (const z of [-0.13, 0.13]) {
    const l = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.035, 0.16, 7), skin);
    l.position.set(x, 0.07, z);
    g.add(l);
  }
  g.traverse((o) => void (o.castShadow = true));
  return g;
}
