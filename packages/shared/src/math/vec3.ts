// Minimal mutable vector type for the simulation. Map JSON uses the tuple `Vec3` from maps/schema.ts;
// sim state uses `V3` objects (same shape Rapier uses). Convert with `fromTuple` / `toTuple`.
import type { Vec3 } from '../maps/schema';

export interface V3 {
  x: number;
  y: number;
  z: number;
}

export const v3 = (x = 0, y = 0, z = 0): V3 => ({ x, y, z });
export const fromTuple = (t: Vec3): V3 => ({ x: t[0], y: t[1], z: t[2] });
export const toTuple = (v: V3): Vec3 => [v.x, v.y, v.z];
export const copyV3 = (out: V3, a: V3): V3 => ((out.x = a.x), (out.y = a.y), (out.z = a.z), out);
export const cloneV3 = (a: V3): V3 => ({ x: a.x, y: a.y, z: a.z });
export const lengthV3 = (a: V3): number => Math.hypot(a.x, a.y, a.z);
export const distV3 = (a: V3, b: V3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

/**
 * View direction for a yaw/pitch pair (radians).
 * Convention: yaw 0 looks toward -z, positive yaw turns left (counter-clockwise seen from above,
 * same as Three.js `rotation.y`). Positive pitch looks up.
 */
export function viewDir(yaw: number, pitch: number, out: V3 = v3()): V3 {
  const cp = Math.cos(pitch);
  out.x = -Math.sin(yaw) * cp;
  out.y = Math.sin(pitch);
  out.z = -Math.cos(yaw) * cp;
  return out;
}
