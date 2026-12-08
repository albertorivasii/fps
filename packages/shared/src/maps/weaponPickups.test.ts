// The weapon pickups of each map (doc 09): one Rocket Launcher pad (central, in the open) and one
// Flamethrower pad (s15, close quarters); valid, away from player spawns and from each other, and a
// player can simply walk over them.
import { beforeAll, describe, expect, it } from 'vitest';
import { PICKUPS } from '../config';
import {
  capsuleBlocked,
  createWorld,
  disposePhysicsWorld,
  initPhysics,
  raycastWorld,
} from '../sim';
import { createPlayerState, spawnPlayer, stepPlayer } from '../sim';
import { maps } from './index';
import { MAP_RULES, validateMap } from './validate';

beforeAll(() => initPhysics());

const PLAYABLE = ['desert-outpost', 'downtown-crossroads', 'drydock'] as const;

describe.each(PLAYABLE)('weapon pickup on %s', (id) => {
  const map = maps[id];
  const pickups = map.weaponPickups ?? [];

  it('has one Rocket Launcher pad and one Flamethrower pad, and the map still validates', () => {
    expect(pickups.map((p) => p.weapon)).toEqual(['rocket', 'flamethrower']);
    const v = validateMap(map);
    expect(v.errors).toEqual([]);
    expect(v.stats.weaponPickups).toBe(2);
  }, 30_000); // full validation walks the nav graph: slow on a busy machine

  it('puts the Flamethrower pad >= 8 m from every spawn and >= 10 m from the rocket pad', () => {
    const [x, , z] = pickups[1]!.pos;
    const nearest = Math.min(...map.spawns.map((s) => Math.hypot(s.pos[0] - x, s.pos[2] - z)));
    expect(nearest).toBeGreaterThanOrEqual(MAP_RULES.pickupMinSpawnDistance);
    const [rx, , rz] = pickups[0]!.pos;
    expect(Math.hypot(rx - x, rz - z)).toBeGreaterThanOrEqual(MAP_RULES.pickupMinApartDistance);
    expect(MAP_RULES.pickupMinApartDistance).toBeGreaterThanOrEqual(10);
  });

  it('has standing room and two ways in at the Flamethrower pad', async () => {
    const w = await createWorld(map);
    const [x, y, z] = pickups[1]!.pos;
    expect(capsuleBlocked(w, { x, y: y + 0.02, z }, 'stand')).toBe(false);
    const N = 32;
    const open: number[] = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const hit = raycastWorld(
        w,
        { x, y: y + 1.0, z },
        { x: Math.cos(a), y: 0, z: Math.sin(a) },
        30,
      );
      const d = hit ? hit.dist : 30;
      expect(d, `direction ${i}`).toBeGreaterThanOrEqual(1.5);
      if (d >= 6) open.push(i);
    }
    let widest = 0;
    for (const i of open)
      for (const k of open) {
        const steps = Math.abs(i - k);
        widest = Math.max(widest, Math.min(steps, N - steps) * (360 / N));
      }
    expect(widest).toBeGreaterThanOrEqual(120);
    disposePhysicsWorld(w);
  });

  it('is at ground level, near the middle of the map, and not next to a player spawn', () => {
    const [x, y, z] = pickups[0]!.pos;
    expect(y).toBeLessThanOrEqual(0.5);
    const cx = (map.bounds.min[0] + map.bounds.max[0]) / 2;
    const cz = (map.bounds.min[2] + map.bounds.max[2]) / 2;
    expect(Math.hypot(x - cx, z - cz)).toBeLessThanOrEqual(12);
    const nearest = Math.min(...map.spawns.map((s) => Math.hypot(s.pos[0] - x, s.pos[2] - z)));
    expect(nearest).toBeGreaterThanOrEqual(MAP_RULES.pickupMinSpawnDistance);
    expect(nearest).toBeGreaterThanOrEqual(9.5);
  });

  it('stands in the open: nothing within 2 m at body height, and long ways out on opposite sides', async () => {
    const w = await createWorld(map);
    const [x, y, z] = pickups[0]!.pos;
    expect(capsuleBlocked(w, { x, y: y + 0.02, z }, 'stand')).toBe(false);
    const N = 32;
    const open: number[] = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const dir = { x: Math.cos(a), y: 0, z: Math.sin(a) };
      const hit = raycastWorld(w, { x, y: y + 1.0, z }, dir, 30);
      const d = hit ? hit.dist : 30;
      expect(d, `direction ${i}`).toBeGreaterThanOrEqual(2);
      if (d >= 6) open.push(i);
    }
    // Not tucked into a corner or a dead end: it can be approached (and shot at) along 6 m+ lines
    // from directions at least 120 degrees apart.
    let widest = 0;
    for (const i of open)
      for (const k of open) {
        const steps = Math.abs(i - k);
        widest = Math.max(widest, Math.min(steps, N - steps) * (360 / N));
      }
    expect(open.length).toBeGreaterThanOrEqual(4);
    expect(widest).toBeGreaterThanOrEqual(120);
    disposePhysicsWorld(w);
  });

  it.each([0, 1])('a player walking across pad %i passes inside the pickup radius', async (n) => {
    const w = await createWorld(map);
    const [x, y, z] = pickups[n]!.pos;
    // Start 1.9 m south of it, facing north (yaw 0 = -z), and walk forward for a second.
    const p = spawnPlayer(createPlayerState(1, 'ar'), { x, y, z: z + 1.9 }, 0, 0);
    let closest = Infinity;
    for (let t = 0; t < 60; t++) {
      stepPlayer(
        p,
        { seq: t, renderTick: t, buttons: 0, yaw: 0, pitch: 0, moveX: 0, moveZ: 127 },
        w,
        t,
      );
      if (Math.abs(p.pos.y - y) <= PICKUPS.heightM)
        closest = Math.min(closest, Math.hypot(p.pos.x - x, p.pos.z - z));
    }
    expect(closest).toBeLessThan(0.2);
    disposePhysicsWorld(w);
  });
});

describe('validator', () => {
  it('rejects two weapon pickups closer than 10 m', () => {
    const base = maps['desert-outpost'];
    const [x, y, z] = base.weaponPickups![0]!.pos;
    const v = validateMap({
      ...base,
      weaponPickups: [
        { weapon: 'rocket', pos: [x, y, z] },
        { weapon: 'flamethrower', pos: [x + 3, y, z] },
      ],
    });
    expect(v.errors.some((e) => e.includes('from weapon pickup #1'))).toBe(true);
  }, 30_000);
});

describe('test-box', () => {
  it('has no weapon pickup (kept bare for sim and combat tests)', () => {
    expect(maps['test-box'].weaponPickups).toBeUndefined();
  });
});
