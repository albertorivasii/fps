// s19 Super Shotgun kill fling: the integrator (direction, range, walls, floor, determinism) and which
// kills fling. Map geometry is a few boxes with an exact slab raycast.
import { describe, expect, it } from 'vitest';
import { THROWABLE_KINDS, WEAPON_IDS } from '@game/shared';
import type { KillWeapon } from '@game/shared';
import { BodyFling, FLING, FLING_CAM, deathCamShove, flingForKill, flingLaunch } from './fling';
import type { FlingRay, FlingStart } from './fling';

type Box = { min: [number, number, number]; max: [number, number, number] };

/** Ray against axis-aligned boxes (slab test); a ray starting inside a box hits at 0. */
function boxesRay(boxes: Box[]): FlingRay {
  return (o, d, maxDist) => {
    let best: { dist: number; normal: { x: number; y: number; z: number } } | null = null;
    const oa = [o.x, o.y, o.z];
    const da = [d.x, d.y, d.z];
    for (const b of boxes) {
      let tmin = -Infinity;
      let tmax = Infinity;
      let axis = 0;
      let ok = true;
      for (let i = 0; i < 3; i++) {
        if (Math.abs(da[i]!) < 1e-12) {
          if (oa[i]! < b.min[i]! || oa[i]! > b.max[i]!) ok = false;
          continue;
        }
        let t1 = (b.min[i]! - oa[i]!) / da[i]!;
        let t2 = (b.max[i]! - oa[i]!) / da[i]!;
        if (t1 > t2) [t1, t2] = [t2, t1];
        if (t1 > tmin) {
          tmin = t1;
          axis = i;
        }
        tmax = Math.min(tmax, t2);
      }
      if (!ok || tmax < Math.max(0, tmin)) continue;
      const dist = Math.max(0, tmin);
      if (dist > maxDist) continue;
      if (!best || dist < best.dist) {
        const n = [0, 0, 0];
        n[axis] = da[axis]! > 0 ? -1 : 1;
        best = { dist, normal: { x: n[0]!, y: n[1]!, z: n[2]! } };
      }
    }
    return best;
  };
}

const FLOOR: Box = { min: [-50, -1, -50], max: [50, 0, 50] };

function run(start: FlingStart, ray: FlingRay | null, frameDt = 1 / 60): BodyFling {
  const f = new BodyFling(start, ray);
  for (let i = 0; i < 2000 && !f.settled; i++) f.step(frameDt);
  return f;
}

const shotFrom = (dist: number, seed = 7): FlingStart => ({
  victim: { x: 0, y: 0, z: 0 },
  shooter: { x: 0, y: 0, z: -dist },
  yaw: 0,
  seed,
});

describe('shotgun kill fling', () => {
  it('only Super Shotgun kills fling the body', () => {
    const all: KillWeapon[] = [...WEAPON_IDS, 'melee', ...THROWABLE_KINDS];
    for (const w of all) expect(flingForKill(w), w).toBe(w === 'shotgun');
  });

  it('throws the body straight away from the shooter', () => {
    const ray = boxesRay([FLOOR]);
    // Shooter south (-z) of the victim: the body goes north (+z).
    const f = run(shotFrom(3), ray);
    expect(f.pos.z).toBeGreaterThan(2);
    expect(Math.abs(f.pos.x)).toBeLessThan(1e-9);
    // Diagonal shooter: travel is along the shooter → victim line.
    const g = run(
      { victim: { x: 1, y: 0, z: 1 }, shooter: { x: -2, y: 0, z: -3 }, yaw: 1, seed: 3 },
      ray,
    );
    const dx = g.pos.x - 1;
    const dz = g.pos.z - 1;
    expect(Math.abs(Math.atan2(dx, dz) - Math.atan2(3, 4))).toBeLessThan(1e-6);
    // The body ends with its back to the throw: facing (-sin yaw, -cos yaw) points at the shooter.
    expect(-Math.sin(f.yaw)).toBeCloseTo(0, 2);
    expect(-Math.cos(f.yaw)).toBeCloseTo(-1, 2);
  });

  it('with no known shooter, throws straight back from the facing', () => {
    const f = run({ victim: { x: 0, y: 0, z: 0 }, shooter: null, yaw: Math.PI / 2, seed: 1 }, null);
    // yaw 90° faces -x, so back is +x.
    expect(f.pos.x).toBeGreaterThan(1.5);
    expect(Math.abs(f.pos.z)).toBeLessThan(1e-9);
  });

  it('throws farther the closer the shooter: about 3.5–9 m (s21: was 2–4 m)', () => {
    const ray = boxesRay([FLOOR]);
    const d = [1, 2, 4, 6, 8, 10, 12, 14].map((r) => run(shotFrom(r), ray).distance);
    for (let i = 1; i < d.length; i++) expect(d[i]!).toBeLessThanOrEqual(d[i - 1]! + 1e-9);
    expect(d[0]).toBeGreaterThan(7.5);
    expect(d[0]).toBeLessThan(10);
    expect(d[d.length - 1]).toBeGreaterThan(3);
    expect(d[d.length - 1]).toBeLessThan(4.5);
    expect(flingLaunch(shotFrom(1)).near).toBe(1);
    expect(flingLaunch(shotFrom(FLING.farM + 3)).near).toBe(0);
  });

  it('arcs up, lands, bounces and settles on the floor', () => {
    const ray = boxesRay([FLOOR]);
    const f = new BodyFling(shotFrom(2), ray);
    let landed = 0;
    let wasGroundedOrLow = false;
    for (let i = 0; i < 400 && !f.settled; i++) {
      f.step(1 / 60);
      expect(f.pos.y).toBeGreaterThanOrEqual(-1e-9); // never through the floor
      const low = f.pos.y < 1e-6;
      if (low && !wasGroundedOrLow) landed++;
      wasGroundedOrLow = low;
    }
    expect(f.apex).toBeGreaterThan(1);
    expect(landed).toBeGreaterThanOrEqual(2); // first landing plus at least one bounce
    expect(f.settled).toBe(true);
    expect(f.grounded).toBe(true);
    expect(f.pos.y).toBe(0);
    expect(f.t).toBeLessThan(FLING.maxSec);
    // Once down, the limbs come to rest.
    const limbs = Array.from(f.limbs);
    f.step(1);
    expect(Array.from(f.limbs)).toEqual(limbs);
  });

  it('lands on a lower floor when thrown off a ledge, and on the start height with no map', () => {
    const ledge: Box = { min: [-5, -1, -5], max: [5, 1.5, 0.5] };
    const low: Box = { min: [-50, -2, -50], max: [50, -1, 50] };
    const f = run(
      { victim: { x: 0, y: 1.5, z: 0 }, shooter: { x: 0, y: 1.5, z: -1 }, yaw: 0, seed: 2 },
      boxesRay([ledge, low]),
    );
    expect(f.pos.z).toBeGreaterThan(0.5);
    expect(f.pos.y).toBeCloseTo(-1, 9);
    const g = run({ ...shotFrom(2), victim: { x: 0, y: 3, z: 0 } }, null);
    expect(g.pos.y).toBe(3);
  });

  it('stops at a wall: neither the feet nor the lying head go through it', () => {
    // Wall face at z = 1.8, thick; shooter close behind.
    const wall: Box = { min: [-10, -1, 1.8], max: [10, 4, 3] };
    const ray = boxesRay([FLOOR, wall]);
    const f = new BodyFling(shotFrom(1), ray);
    while (!f.settled) {
      f.step(1 / 60);
      expect(f.pos.z).toBeLessThanOrEqual(1.8 - FLING.radiusM + 1e-6);
      expect(f.pos.z + f.reach()).toBeLessThanOrEqual(1.8 + 0.05);
    }
    // Ends lying near the wall, head first (a hard hit rebounds a little).
    expect(f.pos.z + FLING.headReachM).toBeGreaterThan(1.8 - 0.4);
    // Without the wall it would have gone much farther.
    expect(run(shotFrom(1), boxesRay([FLOOR])).pos.z).toBeGreaterThan(3);
  });

  it('a wall at an angle deflects instead of being passed through', () => {
    // Wall x >= 1 running along z; the throw is diagonal toward +x +z.
    const wall: Box = { min: [1, -1, -10], max: [3, 4, 20] };
    const f = run(
      { victim: { x: 0, y: 0, z: 0 }, shooter: { x: -1, y: 0, z: -1 }, yaw: 0, seed: 4 },
      boxesRay([FLOOR, wall]),
    );
    expect(f.pos.x).toBeLessThanOrEqual(1 - FLING.radiusM + 1e-6);
    expect(f.pos.z).toBeGreaterThan(0.5);
  });

  it('is deterministic: same seed, same fling, whatever the frame rate', () => {
    const ray = boxesRay([FLOOR]);
    const a = run(shotFrom(3, 11), ray, 1 / 60);
    const b = run(shotFrom(3, 11), ray, 1 / 144);
    const c = run(shotFrom(3, 11), ray, 1 / 30);
    for (const o of [b, c]) {
      expect(o.pos).toEqual(a.pos);
      expect(o.yaw).toBe(a.yaw);
      expect(Array.from(o.limbs)).toEqual(Array.from(a.limbs));
    }
    // Another seed flails differently but travels the same way.
    const d = run(shotFrom(3, 12), ray);
    expect(d.pos).toEqual(a.pos);
    const early = (seed: number) => {
      const f = new BodyFling(shotFrom(3, seed), ray);
      f.step(0.2);
      return Array.from(f.limbs);
    };
    expect(early(12)).not.toEqual(early(11));
  });

  it('own death camera: eases back, stops short of a wall', () => {
    const start = deathCamShove(0, 1, 10);
    expect(start.back).toBe(0);
    const end = deathCamShove(FLING_CAM.sec, 1, 10);
    expect(end.back).toBeCloseTo(FLING_CAM.backNear, 9);
    expect(end.drop).toBeCloseTo(FLING_CAM.dropM, 9);
    expect(deathCamShove(5, 0, 10).back).toBeCloseTo(FLING_CAM.backFar, 9);
    expect(deathCamShove(5, 1, 0.4).back).toBeCloseTo(0.4, 9);
    expect(deathCamShove(5, 1, -1).back).toBe(0);
  });
});
