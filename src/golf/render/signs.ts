import * as THREE from 'three';
import { PartState, type Part } from '../sim/parts';
import type { World } from '../sim/world';

/**
 * The warning signs on a golf hole: gas bottles stand below the window sills, out of sight from the
 * tee, so each one indoors has a sign on the front wall outside it. Red on cream, the red of the
 * bottles; yellow is the caddie's. A sign goes with the brick it is screwed to, or when its bottle
 * has gone. Reads the simulation, never writes to it.
 */

/** Half the diagonal of a sign (m): it has to read from the tee on a phone. */
const R = 0.5;

let face: THREE.CanvasTexture | null = null;
function texture(): THREE.CanvasTexture {
  if (face) return face;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = '#b8301c';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#fbf4e6';
  g.fillRect(11, 11, 106, 106);
  // The bottle, stood upright on a sign that hangs by its corner.
  g.translate(64, 64);
  g.rotate(Math.PI / 4);
  g.fillStyle = '#b8301c';
  g.beginPath();
  g.roundRect(-19, -18, 38, 58, 13);
  g.fill();
  g.fillRect(-7, -30, 14, 14);
  g.fillRect(-15, -39, 30, 9);
  g.fillStyle = '#fbf4e6';
  g.fillRect(-19, 3, 38, 7);
  face = new THREE.CanvasTexture(c);
  face.colorSpace = THREE.SRGBColorSpace;
  face.anisotropy = 4;
  return face;
}

/** Where on the front wall the sign for a bottle goes: the nearest place with brick behind all of it and no porch in front. */
function place(bottle: Part, wall: readonly Part[], porch: readonly Part[]): Part | null {
  const brickAt = (x: number, y: number): boolean => wall.some((b) => Math.abs(b.x - x) <= b.hx + 0.02 && Math.abs(b.y - y) <= b.hy + 0.02);
  const seen = (b: Part): boolean => !porch.some((p) => Math.abs(p.x - b.x) < p.hx + R * 0.7 && Math.abs(p.y - b.y) < p.hy + R + 0.35);
  const near = wall.map((b) => ({ b, d: Math.hypot(b.x - bottle.x, (b.y - bottle.y - 0.3) * 0.8) })).sort((p, q) => p.d - q.d);
  return near.find(({ b }) => seen(b) && [[R, 0], [-R, 0], [0, R], [0, -R]].every(([x, y]) => brickAt(b.x + (x as number) * 0.9, b.y + (y as number) * 0.9)))?.b ?? null;
}

export class Signs {
  readonly group = new THREE.Group();
  private readonly signs: Array<{ mesh: THREE.Mesh; on: Part; bottles: Part[] }> = [];

  constructor(world: World) {
    const wall = world.parts.filter((p) => p.house && p.wall === 'front' && p.kind === 'brick');
    const porch = world.parts.filter((p) => p.house && p.z - p.hz > (wall[0]?.z ?? 0) + 0.3 && p.y > 1);
    const { minX, maxX, maxZ } = world.info.interior;
    const mat = new THREE.MeshStandardMaterial({ map: texture(), roughness: 0.55 });
    for (const b of world.parts) {
      if (!b.volatile || b.z > maxZ || b.x < minX || b.x > maxX) continue;
      const on = place(b, wall, porch);
      if (!on) continue;
      // Bottles standing together share one.
      const same = this.signs.find((s) => Math.hypot(s.on.x - on.x, s.on.y - on.y) < R * 2.2);
      if (same) {
        same.bottles.push(b);
        continue;
      }
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(R * Math.SQRT2, R * Math.SQRT2), mat);
      mesh.rotation.z = Math.PI / 4;
      mesh.position.set(on.x, on.y, on.z + on.hz + 0.03);
      mesh.castShadow = true;
      this.group.add(mesh);
      this.signs.push({ mesh, on, bottles: [b] });
    }
    this.update();
  }

  update(): void {
    for (const s of this.signs) s.mesh.visible = s.on.state === PartState.Intact && s.bottles.some((b) => b.state === PartState.Intact);
  }
}
