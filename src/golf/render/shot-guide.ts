import * as THREE from 'three';
import { SHOT_TUNING, type ClubId } from '../sim/shot';
import type { SlugPath } from '../sim/world';
import type { GolfRenderer } from './scene';

/**
 * The guide for a placed shot: the flight as a run of dots, a ring where it meets the house, and
 * what it does from there drawn through the walls, in the club's own shape. A blast is a ring where
 * it goes off, a drill the line it bores, a sweep the band it cuts. It says where the shot goes.
 * What comes down with it is the player's to work out.
 */

const DOTS = 90;
const BARS = 60;
const INK = 0x221b14;
const YELLOW = 0xffd23f;

const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const a = new THREE.Vector3();
const b = new THREE.Vector3();
const size = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);

const flat = (color: number, opacity = 1): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide });

export class ShotGuide {
  private readonly group = new THREE.Group();
  private readonly mats: Array<{ m: THREE.MeshBasicMaterial; o: number }> = [];
  private readonly dots: THREE.InstancedMesh;
  private readonly bars: THREE.InstancedMesh;
  private readonly rims: THREE.InstancedMesh;
  private readonly entry = new THREE.Group();
  private readonly burst = new THREE.Group();
  private readonly band = new THREE.Group();

  constructor(private readonly r: GolfRenderer) {
    const mat = (color: number, opacity = 1): THREE.MeshBasicMaterial => {
      const m = flat(color, opacity);
      this.mats.push({ m, o: opacity });
      return m;
    };
    const cube = new THREE.BoxGeometry(1, 1, 1);
    this.dots = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), mat(0xffffff, 0.95), DOTS);
    this.rims = new THREE.InstancedMesh(cube, mat(INK, 0.8), BARS);
    this.bars = new THREE.InstancedMesh(cube, mat(YELLOW), BARS);
    [this.dots, this.rims, this.bars].forEach((m, i) => {
      m.count = 0;
      m.frustumCulled = false;
      m.renderOrder = 6 + i;
      this.group.add(m);
    });
    const ring = (g: THREE.Group, r0: number, w: number): void => {
      const rim = new THREE.Mesh(new THREE.RingGeometry(r0 - w * 0.9, r0 + w * 1.9, 48), mat(INK, 0.75));
      const line = new THREE.Mesh(new THREE.RingGeometry(r0, r0 + w, 48), mat(YELLOW));
      rim.renderOrder = 9;
      line.renderOrder = 10;
      g.add(rim, line);
    };
    ring(this.entry, 0.2, 0.05);
    // About what it takes out where it goes off; the shock carries further, and weaker.
    ring(this.burst, SHOT_TUNING.blast.radius * 0.45, 0.05);
    const fill = new THREE.Mesh(new THREE.CircleGeometry(SHOT_TUNING.blast.radius * 0.45, 40), mat(YELLOW, 0.2));
    fill.renderOrder = 8;
    const core = new THREE.Mesh(new THREE.CircleGeometry(0.11, 20), mat(YELLOW));
    core.renderOrder = 10;
    this.burst.add(fill, core);
    const rim = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat(INK, 0.55));
    const cut = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat(YELLOW, 0.62));
    rim.renderOrder = 8;
    cut.renderOrder = 9;
    this.band.add(rim, cut);
    this.group.add(this.entry, this.burst, this.band);
    r.scene.add(this.group);
    this.show(null, 'blast', 1);
  }

  /** Draws a path, or nothing. `strong` is 1 while the player is swinging and less while they are only looking. */
  show(p: SlugPath | null, club: ClubId, strong: number): void {
    this.group.visible = !!p;
    if (!p) return;
    for (const { m, o } of this.mats) m.opacity = o * strong;
    let n = 0;
    let left = 0.8;
    for (let i = 3; i < p.flight.length && n < DOTS; i += 3) {
      a.fromArray(p.flight, i - 3);
      b.fromArray(p.flight, i);
      const len = a.distanceTo(b);
      while (left <= len && n < DOTS) {
        size.lerpVectors(a, b, left / Math.max(1e-6, len));
        m4.makeScale(0.05, 0.05, 0.05).setPosition(size);
        this.dots.setMatrixAt(n++, m4);
        left += 0.5;
      }
      left -= len;
    }
    this.dots.count = n;
    this.dots.instanceMatrix.needsUpdate = true;

    this.entry.visible = !!p.at;
    if (p.at) this.entry.position.set(p.at.x, p.at.y, p.at.z);
    const end = p.inside.length ? p.inside.length - 3 : -1;
    this.burst.visible = club === 'blast' && !!p.at;
    if (p.at) this.burst.position.set(...(end >= 0 ? (p.inside.slice(end, end + 3) as [number, number, number]) : ([p.at.x, p.at.y, p.at.z] as [number, number, number])));

    this.band.visible = club === 'sweep' && end >= 3;
    if (this.band.visible) {
      a.fromArray(p.inside, 0);
      b.fromArray(p.inside, end);
      const [rim, cut] = this.band.children as [THREE.Mesh, THREE.Mesh];
      const len = a.distanceTo(b);
      const tall = SHOT_TUNING.sweep.halfH * 2;
      cut.scale.set(len, tall, 1);
      rim.scale.set(len + 0.12, tall + 0.12, 1);
      this.band.position.addVectors(a, b).multiplyScalar(0.5);
      this.band.rotation.y = p.axis === 'x' ? 0 : Math.PI / 2;
    }

    // The line through the house, in dashes.
    let k = 0;
    if (club !== 'sweep' && p.at && end >= 0) {
      a.set(p.at.x, p.at.y, p.at.z);
      b.fromArray(p.inside, end);
      const len = a.distanceTo(b);
      const dash = club === 'drill' ? 0.42 : 0.24;
      const gap = 0.16;
      size.subVectors(b, a).normalize();
      q.setFromUnitVectors(Z, size);
      const w = club === 'drill' ? 0.13 : 0.06;
      for (let d = 0; d < len && k < BARS; d += dash + gap) {
        const l = Math.min(dash, len - d);
        const mid = a.clone().addScaledVector(size, d + l / 2);
        this.bars.setMatrixAt(k, m4.compose(mid, q, new THREE.Vector3(w, w, l)));
        this.rims.setMatrixAt(k++, m4.compose(mid, q, new THREE.Vector3(w + 0.07, w + 0.07, l + 0.07)));
      }
    }
    this.bars.count = this.rims.count = k;
    this.bars.instanceMatrix.needsUpdate = this.rims.instanceMatrix.needsUpdate = true;
  }

  /** Rings face the camera and keep a steady size. */
  face(): void {
    const cam = this.r.camera;
    this.entry.quaternion.copy(cam.quaternion);
    this.burst.quaternion.copy(cam.quaternion);
    this.entry.scale.setScalar(Math.max(1, cam.position.distanceTo(this.entry.position) / 18));
  }
}
