// Map 3, Drydock: validator targets (doc 10), the agreed material/environment ids, and a sim check
// that the Rapier world builds and every ladder really gets a player onto its 3.5 m platform.
import { beforeAll, describe, expect, it } from 'vitest';
import { createWorld, disposePhysicsWorld, initPhysics } from '../sim/physics';
import { stepPlayer } from '../sim/player';
import { createPlayerState, spawnPlayer } from '../sim/state';
import { BODY } from '../config/player';
import { getMap, maps } from './index';
import type { Lane, MapData } from './schema';
import { facingVector, validateMap } from './validate';

const map = maps.drydock;

describe('drydock.json', () => {
  const v = validateMap(map);

  it('is registered under its own id', () => {
    expect(map.id).toBe('drydock');
    expect(getMap('drydock')).toBe(map);
  });

  it('passes the validator with no errors or warnings', () => {
    expect(v.errors).toEqual([]);
    expect(v.warnings).toEqual([]);
    expect(v.ok).toBe(true);
  });

  it('meets the doc 10 targets', () => {
    expect(v.stats.spawns).toBeGreaterThanOrEqual(12);
    expect(v.stats.spawns).toBeLessThanOrEqual(16);
    for (const lane of ['long', 'medium', 'short'] as const)
      expect(v.stats.spawnsPerLane[lane], lane).toBeGreaterThanOrEqual(4);
    // both ends of the map get spawns in every lane
    for (const lane of ['long', 'medium', 'short'] as const) {
      const zs = map.spawns.filter((s) => s.lane === lane).map((s) => s.pos[2]);
      expect(Math.min(...zs), `${lane} north`).toBeLessThan(-15);
      expect(Math.max(...zs), `${lane} south`).toBeGreaterThan(15);
    }
    expect(v.stats.platformShare).toBeGreaterThanOrEqual(0.2);
    expect(v.stats.platformShare).toBeLessThanOrEqual(0.3);
    expect(v.stats.maxSpawnWalkSeconds).toBeLessThanOrEqual(12);
    expect(v.stats.platforms.length).toBeGreaterThanOrEqual(3);
    expect(v.stats.platforms.every((p) => p.reachable && p.ladders >= 2)).toBe(true);
    expect(v.stats.platforms.every((p) => p.top === 3.5)).toBe(true);
  });

  it('uses only the agreed material ids and the harbor environment', () => {
    const agreed = new Set([
      'concrete_wet',
      'container_red',
      'container_blue',
      'container_green',
      'container_yellow',
      'ship_hull',
      'steel_grating',
      'concrete',
      'rusted_metal',
      'wood',
      'wood_crate',
    ]);
    const used = new Set(map.brushes.map((b) => b.material));
    expect([...used].filter((m) => !agreed.has(m))).toEqual([]);
    for (const m of ['concrete_wet', 'ship_hull', 'steel_grating', 'container_red'])
      expect(used.has(m), m).toBe(true);
    expect(map.environment.hdri).toBe('harbor_sunset');
  });

  it('keeps every brush and ladder inside the bounds', () => {
    const { min, max } = map.bounds;
    for (const b of map.brushes)
      for (let a = 0; a < 3; a++) {
        expect(b.min[a]!).toBeGreaterThanOrEqual(min[a]!);
        expect(b.max[a]!).toBeLessThanOrEqual(max[a]!);
      }
  });
});

/**
 * Eye-level sightlines between standing points on the ground (y = 0), both ends inside one lane.
 * Points are a 1.25 m grid where a standing capsule fits; a line counts when no brush cuts the
 * segment between the two eyes. Returns, per lane, the longest line and the median over points of
 * each point's longest line.
 */
function laneSightlines(m: MapData): Record<Lane, { longest: number; median: number; n: number }> {
  const STEP = 1.25;
  const eye = BODY.standEyeHeight;
  const r = BODY.capsuleRadius;
  const longMax = Number(/x<(-?[\d.]+)/.exec(m.lanes.long)![1]);
  const shortMin = Number(/x>(-?[\d.]+)/.exec(m.lanes.short)![1]);
  const laneOf = (x: number): Lane => (x < longMax ? 'long' : x > shortMin ? 'short' : 'medium');
  const fits = (x: number, z: number) =>
    !m.brushes.some(
      (b) =>
        b.min[0] < x + r &&
        b.max[0] > x - r &&
        b.min[1] < BODY.standHeight &&
        b.max[1] > 0.05 &&
        b.min[2] < z + r &&
        b.max[2] > z - r,
    );
  const blocked = (a: readonly number[], c: readonly number[]) =>
    m.brushes.some((b) => {
      let t0 = 0;
      let t1 = 1;
      for (let k = 0; k < 3; k++) {
        const d = c[k]! - a[k]!;
        if (Math.abs(d) < 1e-9) {
          if (a[k]! <= b.min[k]! || a[k]! >= b.max[k]!) return false;
          continue;
        }
        const u = (b.min[k]! - a[k]!) / d;
        const v = (b.max[k]! - a[k]!) / d;
        t0 = Math.max(t0, Math.min(u, v));
        t1 = Math.min(t1, Math.max(u, v));
        if (t0 >= t1) return false;
      }
      return true;
    });
  const pts: Record<Lane, number[][]> = { long: [], medium: [], short: [] };
  for (let x = m.bounds.min[0] + STEP / 2; x < m.bounds.max[0]; x += STEP)
    for (let z = m.bounds.min[2] + STEP / 2; z < m.bounds.max[2]; z += STEP)
      if (fits(x, z)) pts[laneOf(x)].push([x, eye, z]);
  const out = {} as Record<Lane, { longest: number; median: number; n: number }>;
  for (const lane of ['long', 'medium', 'short'] as const) {
    const p = pts[lane];
    const best = new Array<number>(p.length).fill(0);
    for (let i = 0; i < p.length; i++)
      for (let j = i + 1; j < p.length; j++) {
        const d = Math.hypot(p[i]![0]! - p[j]![0]!, p[i]![2]! - p[j]![2]!);
        if (d <= best[i]! && d <= best[j]!) continue;
        if (blocked(p[i]!, p[j]!)) continue;
        best[i] = Math.max(best[i]!, d);
        best[j] = Math.max(best[j]!, d);
      }
    const sorted = [...best].sort((a, b) => a - b);
    out[lane] = {
      longest: sorted[sorted.length - 1]!,
      median: sorted[Math.floor((sorted.length - 1) / 2)]!,
      n: p.length,
    };
  }
  return out;
}

describe('drydock.json lane sightlines (doc 10)', () => {
  const s = laneSightlines(map);

  it('samples every lane densely enough to mean something', () => {
    for (const lane of ['long', 'medium', 'short'] as const)
      expect(s[lane].n, lane).toBeGreaterThan(300);
  });

  it('long lane (quay) has a 50-70 m sightline', () => {
    expect(s.long.longest).toBeGreaterThanOrEqual(50);
    expect(s.long.longest).toBeLessThanOrEqual(70);
    expect(s.long.median).toBeGreaterThanOrEqual(35);
  });

  it('medium lane (yard) fights at 20-40 m', () => {
    expect(s.medium.median).toBeGreaterThanOrEqual(20);
    expect(s.medium.median).toBeLessThanOrEqual(40);
    expect(s.medium.longest).toBeLessThanOrEqual(40);
  });

  it('short lane (warehouse) stays at 15 m or less, with no line past 18 m', () => {
    expect(s.short.median).toBeLessThanOrEqual(15);
    expect(s.short.longest).toBeLessThanOrEqual(18);
  });
});

describe('drydock.json in the sim', () => {
  beforeAll(() => initPhysics());

  it('every ladder takes a player from the ground up onto its platform', async () => {
    const w = await createWorld(map);
    expect(w.ladders).toHaveLength(map.ladders.length);
    map.ladders.forEach((l, i) => {
      const [fx, fz] = facingVector(l.facing);
      const yaw = Math.atan2(-fx, -fz); // yaw 0 faces -z, forward = (-sin, -cos)
      const start = { x: l.base[0] - fx * 1.2, y: l.base[1], z: l.base[2] - fz * 1.2 };
      const p = spawnPlayer(createPlayerState(1, 'ar'), start, yaw, 0);
      const top = l.base[1] + l.height;
      let climbed = false;
      for (let t = 0; t < 240; t++) {
        stepPlayer(
          p,
          { seq: t, renderTick: t, buttons: 0, yaw, pitch: 0, moveX: 0, moveZ: 127 },
          w,
          t,
        );
        if (p.ladder === i) climbed = true;
        // stop pushing once up, or the player walks off the far side of a narrow platform
        if (climbed && p.grounded && p.ladder < 0 && p.mantle === null && p.pos.y > top - 0.1)
          break;
      }
      expect(climbed, `ladder #${i} grabbed`).toBe(true);
      expect(p.grounded, `ladder #${i} grounded at the top`).toBe(true);
      expect(Math.abs(p.pos.y - top), `ladder #${i} top height (y ${p.pos.y})`).toBeLessThan(0.1);
      const along = (p.pos.x - l.base[0]) * fx + (p.pos.z - l.base[2]) * fz;
      expect(along, `ladder #${i} ends on the platform`).toBeGreaterThan(0);
    });
    disposePhysicsWorld(w);
  });
});
