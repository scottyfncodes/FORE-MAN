import * as THREE from 'three';

/** What the sun's shadow map covers: a square this far each way (m) round the house, square on to the light. */
export const SHADOW = { half: 17, at: [0, 0, -2] as const };

/**
 * Whether a ball of radius r at (x, y, z) can put a shadow on the map. Scenery that cannot is
 * drawn without one: it would be drawn a second time for nothing.
 */
export function shadowReach(sunAt: readonly [number, number, number]): (x: number, y: number, z: number, r: number) => boolean {
  const target = new THREE.Vector3(...SHADOW.at);
  const view = new THREE.Matrix4().lookAt(new THREE.Vector3(...sunAt), target, new THREE.Vector3(0, 1, 0)).invert();
  const v = new THREE.Vector3();
  return (x, y, z, r) => {
    v.set(x, y, z).sub(target).applyMatrix4(view);
    return Math.abs(v.x) <= SHADOW.half + r && Math.abs(v.y) <= SHADOW.half + r;
  };
}
