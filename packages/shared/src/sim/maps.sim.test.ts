// Every registered map works with the movement sim: spawns are free, players land and can walk.
import { beforeAll, describe, expect, it } from 'vitest';
import { MAP_IDS, maps } from '../maps';
import { DEG2RAD } from '../math/vec3';
import { capsuleBlocked, createWorld, disposePhysicsWorld } from './physics';
import { stepPlayer } from './player';
import { createPlayerState, spawnPlayer } from './state';
import { initPhysics } from './physics';

beforeAll(() => initPhysics());

describe.each(MAP_IDS)('map %s', (id) => {
  it('every spawn is clear, and a player spawned there lands and can walk', async () => {
    const map = maps[id];
    const w = await createWorld(map);
    for (const sp of map.spawns) {
      const pos = { x: sp.pos[0], y: sp.pos[1], z: sp.pos[2] };
      expect(capsuleBlocked(w, { ...pos, y: pos.y + 0.02 }, 'stand'), `spawn ${sp.pos}`).toBe(
        false,
      );
      const p = spawnPlayer(createPlayerState(1, 'ar'), pos, sp.yaw * DEG2RAD, 0);
      for (let t = 0; t < 30; t++)
        stepPlayer(
          p,
          { seq: t, renderTick: t, buttons: 0, yaw: p.yaw, pitch: 0, moveX: 0, moveZ: 0 },
          w,
          t,
        );
      expect(p.grounded, `spawn ${sp.pos} grounded`).toBe(true);
      expect(Math.abs(p.pos.y - pos.y), `spawn ${sp.pos} height`).toBeLessThan(0.1);
      for (let t = 30; t < 60; t++)
        stepPlayer(
          p,
          { seq: t, renderTick: t, buttons: 0, yaw: p.yaw, pitch: 0, moveX: 0, moveZ: 127 },
          w,
          t,
        );
      expect(Number.isFinite(p.pos.x) && Number.isFinite(p.pos.z)).toBe(true);
    }
    disposePhysicsWorld(w);
  });
});
