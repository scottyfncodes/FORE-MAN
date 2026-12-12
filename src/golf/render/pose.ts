import { DEG } from '../sim/math';
import type { HouseInfo } from '../sim/house';

export interface Pose {
  pos: { x: number; y: number; z: number };
  look: { x: number; y: number; z: number };
  /** Vertical field of view, degrees. */
  fov: number;
}

/**
 * The aiming view: behind the tee, the whole house in frame at any aspect ratio.
 * Plain numbers, so a tool without a renderer can cast the same rays a tap does.
 */
export function aimPose(info: HouseInfo, aspect: number, zoom: boolean): Pose {
  // Over the golfer's shoulder, the whole house across the screen. Zoom moves up to the front wall.
  const portrait = aspect < 0.9;
  const tx = info.tee.x * 0.7;
  const pos = zoom ? { x: 0.8 + tx * 0.5, y: 3.1, z: 10.5 } : { x: (portrait ? 0.2 : 1.0) + tx, y: portrait ? 3.9 : 3.4, z: info.tee.z + (portrait ? 6.9 : 6) };
  // Tilted down a little so the golfer and the tee sit in the foreground, the house above them.
  // Taller houses tilt the view up a little, wider ones widen it.
  const tall0 = Math.max(0, info.ridgeY - 8.35);
  const look = zoom ? { x: 0.3 + tx * 0.3, y: 2.6, z: 0 } : { x: 0.3 + tx * 0.4, y: portrait ? 1.0 + tall0 * 0.45 : info.ridgeY * 0.42, z: -2 };
  const halfW = (zoom ? 4.9 : 6.4) * Math.max(1, (info.W + 1.6) / 10.6);
  const dist = Math.hypot(pos.x - look.x, pos.y - look.y, pos.z - look.z);
  const hfov = 2 * Math.atan(halfW / dist);
  // Also keep the house's height in frame (it matters on wide screens).
  const tall = (2 * Math.atan(((info.ridgeY + 1.6) * (zoom ? 0.5 : 0.9)) / dist)) / DEG;
  const fov = Math.max(zoom ? 24 : tall, Math.min(zoom ? 70 : 64, (2 * Math.atan(Math.tan(hfov / 2) / aspect)) / DEG));
  return { pos, look, fov };
}

/**
 * The Dynamite Golf view: behind the golfer, both traps and the whole sky the sticks use in frame.
 * It never moves during play, because the player aims by touching the stick plane: a touch has to
 * mean the same spot from the first throw to the last.
 */
export function dynamitePose(info: HouseInfo, range: { trapX: number; planeZ: number; ceiling: number }, aspect: number): Pose {
  const portrait = aspect < 0.9;
  const halfW = range.trapX + 1.5;
  // Upright, the width decides: stand far enough back that both traps fit without a fisheye.
  const back = portrait ? Math.max(info.tee.z + 8, range.planeZ + halfW / (aspect * Math.tan(30 * DEG))) : info.tee.z + 7.5;
  const pos = { x: info.tee.x * 0.45 + (portrait ? 0.1 : 0.5), y: portrait ? 3.1 : 1.9, z: back };
  const dist = pos.z - range.planeZ;
  let fov = Math.max(30, (2 * Math.atan(Math.tan(Math.atan(halfW / dist)) / aspect)) / DEG);
  // The golfer's feet sit near the bottom edge (just under it on a wide screen, where height is
  // what is short); the top of the highest arc has to clear the HUD.
  const feet = Math.atan2(-pos.y, pos.z - info.tee.z);
  const top = Math.atan2(range.ceiling - pos.y, dist);
  const sFeet = portrait ? 0.14 : -0.05;
  const sTop = portrait ? 0.8 : 0.78;
  let pitch = 0;
  for (let i = 0; i < 60; i++) {
    const half = Math.tan((fov / 2) * DEG);
    pitch = feet - Math.atan((2 * sFeet - 1) * half);
    if (Math.tan(top - pitch) <= (2 * sTop - 1) * half) break;
    fov += 1;
  }
  const look = { x: pos.x * 0.2, y: pos.y + Math.tan(pitch) * dist, z: range.planeZ };
  return { pos, look, fov };
}
