// Downtown Crossroads: lane sightlines against the doc 10 ranges (Long 50-70 m, Medium 20-40 m,
// Short <= 15 m). The validator does not measure these, so this file does.
//
// Method: standing points on a grid (1 m in the short lane, 1.5 m elsewhere) on every `floor` and `platform` brush top where a capsule
// fits. Two points see each other when the eye-to-eye segment (1.65 m up, D80) crosses no brush and
// no ramp. For a group of points, "typical" is the median of each point's farthest visible point
// and "longest" is the longest sightline between any two points of the group.
import { describe, expect, it } from 'vitest';
import { BODY } from '../config/player';
import { maps } from './index';
import type { MapData, Vec3 } from './schema';

const EYE = 1.65;
/** Pairwise ray tests take about a second per lane, more when the whole suite runs in parallel. */
const SLOW = 60_000;

interface Box {
  min: Vec3;
  max: Vec3;
}
interface Point {
  x: number;
  z: number;
  /** Height of the surface the point stands on. */
  h: number;
  eye: Vec3;
}
interface Sightlines {
  points: number;
  typical: number;
  longest: number;
  /** Ends of the longest sightline, for the failure message. */
  ends: string;
}

/** Everything that blocks a shot: brushes except floors, and ramps as ten stair-step boxes each. */
function blockers(map: MapData): Box[] {
  const out: Box[] = map.brushes
    .filter((b) => !(b.tags ?? []).includes('floor'))
    .map((b) => ({ min: b.min, max: b.max }));
  for (const r of map.ramps) {
    const steps = 10;
    const lowY = Math.min(r.from[1], r.to[1]);
    for (let i = 0; i < steps; i++) {
      const at = (t: number, k: 0 | 2) => r.from[k] + (r.to[k] - r.from[k]) * t;
      const [ax, az, bx, bz] = [
        at(i / steps, 0),
        at(i / steps, 2),
        at((i + 1) / steps, 0),
        at((i + 1) / steps, 2),
      ];
      const alongZ = Math.abs(r.to[2] - r.from[2]) > Math.abs(r.to[0] - r.from[0]);
      const top = r.from[1] + ((r.to[1] - r.from[1]) * i) / steps;
      if (top <= lowY) continue;
      const half = r.width / 2;
      out.push(
        alongZ
          ? { min: [ax - half, lowY, Math.min(az, bz)], max: [ax + half, top, Math.max(az, bz)] }
          : { min: [Math.min(ax, bx), lowY, az - half], max: [Math.max(ax, bx), top, az + half] },
      );
    }
  }
  return out;
}

function standingPoints(map: MapData, grid: number): Point[] {
  const r = BODY.capsuleRadius;
  const pts: Point[] = [];
  const [x0, , z0] = map.bounds.min;
  const [x1, , z1] = map.bounds.max;
  const fits = (x: number, h: number, z: number) =>
    !map.brushes.some(
      (b) =>
        b.min[0] < x + r &&
        b.max[0] > x - r &&
        b.min[2] < z + r &&
        b.max[2] > z - r &&
        b.min[1] < h + BODY.standHeight - 1e-4 &&
        b.max[1] > h + 0.05,
    );
  for (let x = x0 + 0.75; x < x1; x += grid)
    for (let z = z0 + 0.75; z < z1; z += grid)
      for (const b of map.brushes) {
        const tags = b.tags ?? [];
        if (!tags.includes('floor') && !tags.includes('platform')) continue;
        if (x < b.min[0] || x > b.max[0] || z < b.min[2] || z > b.max[2]) continue;
        const h = b.max[1];
        if (fits(x, h, z)) pts.push({ x, z, h, eye: [x, h + EYE, z] });
      }
  return pts;
}

/** Segment a-b against every box (slab test). */
function canSee(a: Vec3, b: Vec3, boxes: Box[]): boolean {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  for (const box of boxes) {
    let t0 = 0;
    let t1 = 1;
    let hit = true;
    for (let k = 0; k < 3 && hit; k++) {
      if (Math.abs(d[k]!) < 1e-9) hit = a[k]! > box.min[k]! && a[k]! < box.max[k]!;
      else {
        let ta = (box.min[k]! - a[k]!) / d[k]!;
        let tb = (box.max[k]! - a[k]!) / d[k]!;
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta);
        t1 = Math.min(t1, tb);
        hit = t0 < t1;
      }
    }
    if (hit) return false;
  }
  return true;
}

function sightlines(points: Point[], boxes: Box[]): Sightlines {
  const far = new Float64Array(points.length);
  let longest = 0;
  let ends = '';
  for (let i = 0; i < points.length; i++)
    for (let j = i + 1; j < points.length; j++) {
      const a = points[i]!;
      const b = points[j]!;
      const dist = Math.hypot(a.eye[0] - b.eye[0], a.eye[1] - b.eye[1], a.eye[2] - b.eye[2]);
      if (dist <= far[i]! && dist <= far[j]!) continue;
      if (!canSee(a.eye, b.eye, boxes)) continue;
      far[i] = Math.max(far[i]!, dist);
      far[j] = Math.max(far[j]!, dist);
      if (dist > longest) {
        longest = dist;
        ends = `(${a.x}, ${a.z}) -> (${b.x}, ${b.z})`;
      }
    }
  const sorted = [...far].sort((p, q) => p - q);
  return {
    points: points.length,
    typical: sorted[Math.floor(sorted.length / 2)] ?? 0,
    longest,
    ends,
  };
}

describe('downtown-crossroads sightlines (doc 10 lane ranges)', () => {
  const map = maps['downtown-crossroads'];
  const boxes = blockers(map);
  // the fine grid only where the target is tight: the pair count grows with the 4th power
  const fine = standingPoints(map, 1).filter((p) => p.h < 1);
  const pts = standingPoints(map, 1.5);
  const ground = pts.filter((p) => p.h < 1);
  // lanes: long x < -17, medium -17 <= x <= 10, short x > 10 (map.lanes)

  it(
    'short lane: ground sightlines inside the lane stay short',
    () => {
      const s = sightlines(
        fine.filter((p) => p.x > 10),
        boxes,
      );
      expect(s.points).toBeGreaterThan(500);
      expect(s.typical, 'typical').toBeLessThanOrEqual(15);
      expect(s.longest, `longest ${s.ends}`).toBeLessThanOrEqual(18.5);
    },
    SLOW,
  );

  it(
    'short lane: the back alley alone is no longer',
    () => {
      const s = sightlines(
        fine.filter((p) => p.x > 20),
        boxes,
      );
      expect(s.typical, 'typical').toBeLessThanOrEqual(15);
      expect(s.longest, `longest ${s.ends}`).toBeLessThanOrEqual(18.5);
    },
    SLOW,
  );

  it(
    'medium lane: the main street plays at 20-40 m',
    () => {
      const street = sightlines(
        ground.filter((p) => p.x > -10 && p.x < 10),
        boxes,
      );
      expect(street.typical, 'typical').toBeGreaterThanOrEqual(20);
      expect(street.typical, 'typical').toBeLessThanOrEqual(40);
      expect(street.longest, `longest ${street.ends}`).toBeLessThanOrEqual(40);
      // the whole lane, with the plaza, the shop and the garage ground floor
      const lane = sightlines(
        ground.filter((p) => p.x >= -17 && p.x <= 10),
        boxes,
      );
      expect(lane.longest, `longest ${lane.ends}`).toBeLessThanOrEqual(45);
    },
    SLOW,
  );

  it(
    'long lane: the rail deck and the walkway under it give 50-70 m',
    () => {
      const deck = sightlines(
        pts.filter((p) => p.x < -17 && p.h > 3),
        boxes,
      );
      const walkway = sightlines(
        ground.filter((p) => p.x < -17),
        boxes,
      );
      for (const s of [deck, walkway]) {
        expect(s.longest, `longest ${s.ends}`).toBeGreaterThanOrEqual(50);
        expect(s.longest, `longest ${s.ends}`).toBeLessThanOrEqual(70);
        expect(s.typical, 'typical').toBeGreaterThanOrEqual(40);
      }
    },
    SLOW,
  );
});
