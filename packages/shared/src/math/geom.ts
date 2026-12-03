// Pure ray/shape intersection math for hitscan against hitboxes (doc 03). No Rapier: lag compensation
// rewinds hitboxes that live outside the physics world, so these run on plain numbers.
import type { V3 } from './vec3';

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Moves `current` toward `target` by at most `maxDelta`. */
export const moveToward = (current: number, target: number, maxDelta: number): number =>
  Math.abs(target - current) <= maxDelta
    ? target
    : current + Math.sign(target - current) * maxDelta;

const dot = (ax: number, ay: number, az: number, bx: number, by: number, bz: number): number =>
  ax * bx + ay * by + az * bz;

/**
 * Distance along a ray (unit `dir`) to the first hit on a sphere, or null.
 * A ray starting inside the sphere hits at distance 0.
 */
export function raySphere(origin: V3, dir: V3, center: V3, radius: number): number | null {
  const ox = origin.x - center.x;
  const oy = origin.y - center.y;
  const oz = origin.z - center.z;
  const b = dot(ox, oy, oz, dir.x, dir.y, dir.z);
  const c = dot(ox, oy, oz, ox, oy, oz) - radius * radius;
  if (c <= 0) return 0;
  if (b > 0) return null;
  const disc = b * b - c;
  if (disc < 0) return null;
  return -b - Math.sqrt(disc);
}

/**
 * Distance along a ray (unit `dir`) to the first hit on a capsule (segment `a`-`b`, `radius`), or null.
 * A ray starting inside the capsule hits at distance 0.
 */
export function rayCapsule(origin: V3, dir: V3, a: V3, b: V3, radius: number): number | null {
  const bax = b.x - a.x;
  const bay = b.y - a.y;
  const baz = b.z - a.z;
  const oax = origin.x - a.x;
  const oay = origin.y - a.y;
  const oaz = origin.z - a.z;
  const baba = dot(bax, bay, baz, bax, bay, baz);
  const bard = dot(bax, bay, baz, dir.x, dir.y, dir.z);
  const baoa = dot(bax, bay, baz, oax, oay, oaz);
  const rdoa = dot(dir.x, dir.y, dir.z, oax, oay, oaz);
  const oaoa = dot(oax, oay, oaz, oax, oay, oaz);

  // Inside test: closest point on the segment to the origin.
  const tSeg = baba > 0 ? clamp(baoa / baba, 0, 1) : 0;
  const cx = oax - bax * tSeg;
  const cy = oay - bay * tSeg;
  const cz = oaz - baz * tSeg;
  if (cx * cx + cy * cy + cz * cz <= radius * radius) return 0;

  // Infinite cylinder (Inigo Quilez's capsule intersection).
  const qa = baba - bard * bard;
  const qb = baba * rdoa - baoa * bard;
  const qc = baba * oaoa - baoa * baoa - radius * radius * baba;
  const h = qb * qb - qa * qc;
  if (h >= 0 && qa > 1e-12) {
    const t = (-qb - Math.sqrt(h)) / qa;
    const y = baoa + t * bard;
    if (t >= 0 && y > 0 && y < baba) return t;
  }
  // End caps.
  const capA = raySphere(origin, dir, a, radius);
  const capB = raySphere(origin, dir, b, radius);
  if (capA === null) return capB;
  if (capB === null) return capA;
  return Math.min(capA, capB);
}

/** Squared distance between a point and segment `a`-`b`. */
export function pointSegmentDistSq(p: V3, a: V3, b: V3): number {
  const bax = b.x - a.x;
  const bay = b.y - a.y;
  const baz = b.z - a.z;
  const baba = dot(bax, bay, baz, bax, bay, baz);
  const t = baba > 0 ? clamp(dot(p.x - a.x, p.y - a.y, p.z - a.z, bax, bay, baz) / baba, 0, 1) : 0;
  const dx = p.x - (a.x + bax * t);
  const dy = p.y - (a.y + bay * t);
  const dz = p.z - (a.z + baz * t);
  return dx * dx + dy * dy + dz * dz;
}

/** Squared distance between segments `p1`-`q1` and `p2`-`q2` (Ericson, Real-Time Collision Detection 5.1.9). */
export function segmentSegmentDistSq(p1: V3, q1: V3, p2: V3, q2: V3): number {
  const d1x = q1.x - p1.x,
    d1y = q1.y - p1.y,
    d1z = q1.z - p1.z;
  const d2x = q2.x - p2.x,
    d2y = q2.y - p2.y,
    d2z = q2.z - p2.z;
  const rx = p1.x - p2.x,
    ry = p1.y - p2.y,
    rz = p1.z - p2.z;
  const a = dot(d1x, d1y, d1z, d1x, d1y, d1z);
  const e = dot(d2x, d2y, d2z, d2x, d2y, d2z);
  const f = dot(d2x, d2y, d2z, rx, ry, rz);
  let s: number;
  let t: number;
  if (a <= 1e-12 && e <= 1e-12) {
    s = t = 0;
  } else if (a <= 1e-12) {
    s = 0;
    t = clamp(f / e, 0, 1);
  } else {
    const c = dot(d1x, d1y, d1z, rx, ry, rz);
    if (e <= 1e-12) {
      t = 0;
      s = clamp(-c / a, 0, 1);
    } else {
      const b = dot(d1x, d1y, d1z, d2x, d2y, d2z);
      const denom = a * e - b * b;
      s = denom > 1e-12 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }
  const dx = p1.x + d1x * s - (p2.x + d2x * t);
  const dy = p1.y + d1y * s - (p2.y + d2y * t);
  const dz = p1.z + d1z * s - (p2.z + d2z * t);
  return dx * dx + dy * dy + dz * dz;
}
