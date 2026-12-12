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
 * The Dynamite Golf view: a little above and behind the golfer, so the toss from the launcher at
 * their side, the contact zone ahead of them and the arc into the house all read as depth on the
 * lawn below. Fitted to the screen: the golfer's feet near the bottom, the top of the highest toss
 * and the ridge under the HUD, and the traps at the corners of the house inside the sides. It never
 * moves during play, so the timing a player learns is the timing they see.
 */
export function dynamitePose(info: HouseInfo, range: { trapX: number; planeZ: number; ceiling: number; apex?: { y: number; z: number } }, aspect: number): Pose {
  const portrait = aspect < 0.9;
  const tee = info.tee;
  const pos = { x: tee.x * 0.6 + 0.55, y: portrait ? 5.9 : 5.1, z: tee.z + (portrait ? 7.4 : 6.6) };
  const halfW = range.trapX + 0.9;
  const dist = pos.z - range.planeZ;
  let fov = Math.max(34, (2 * Math.atan(Math.tan(Math.atan(halfW / dist)) / aspect)) / DEG);
  // The golfer's feet, and the highest thing that has to show: the ridge, or the top of a lob.
  const feet = Math.atan2(-pos.y, pos.z - tee.z);
  const apex = range.apex ?? { y: range.ceiling, z: tee.z - 10 };
  const top = Math.max(Math.atan2(info.ridgeY + 0.8 - pos.y, pos.z + info.D * 0.5), Math.atan2(apex.y + 0.6 - pos.y, pos.z - apex.z));
  const sFeet = portrait ? 0.15 : 0.06;
  const sTop = portrait ? 0.76 : 0.8;
  let pitch = 0;
  for (let i = 0; i < 60; i++) {
    const half = Math.tan((fov / 2) * DEG);
    pitch = feet - Math.atan((2 * sFeet - 1) * half);
    if (Math.tan(top - pitch) <= (2 * sTop - 1) * half) break;
    fov += 1;
  }
  const look = { x: pos.x * 0.25, y: pos.y + Math.tan(pitch) * dist, z: range.planeZ };
  return { pos, look, fov };
}
