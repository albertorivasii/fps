// Map 3, Drydock: validator targets (doc 10), the agreed material/environment ids, and a sim check
// that the Rapier world builds and every ladder really gets a player onto its 3.5 m platform.
import { beforeAll, describe, expect, it } from 'vitest';
import { createWorld, disposePhysicsWorld, initPhysics } from '../sim/physics';
import { stepPlayer } from '../sim/player';
import { createPlayerState, spawnPlayer } from '../sim/state';
import { getMap, maps } from './index';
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
