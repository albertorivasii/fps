// Downtown Crossroads in the real movement sim: every ladder can be climbed and both ramps walked.
// (Spawns are covered for every registered map by sim/maps.sim.test.ts.)
import { beforeAll, describe, expect, it } from 'vitest';
import { createWorld, disposePhysicsWorld, initPhysics } from '../sim/physics';
import type { PhysicsWorld } from '../sim/physics';
import { stepPlayer } from '../sim/player';
import { createPlayerState, spawnPlayer } from '../sim/state';
import { maps } from './index';
import { facingVector } from './validate';

beforeAll(() => initPhysics());

/** Spawns at (x, y, z) facing `yaw` and holds forward for `ticks`. Returns the final feet height. */
function walk(w: PhysicsWorld, x: number, y: number, z: number, yaw: number, ticks: number) {
  const p = spawnPlayer(createPlayerState(1, 'ar'), { x, y, z }, yaw, 0);
  for (let t = 0; t < ticks; t++)
    stepPlayer(
      p,
      { seq: t, renderTick: t, buttons: 0, yaw: p.yaw, pitch: 0, moveX: 0, moveZ: 127 },
      w,
      t,
    );
  return p.pos.y;
}

describe('downtown-crossroads in the sim', () => {
  const map = maps['downtown-crossroads'];

  it('every ladder takes a player from its base to the platform', async () => {
    const w = await createWorld(map);
    for (const l of map.ladders) {
      const [fx, fz] = facingVector(l.facing);
      // yaw 0 faces -z, +yaw turns toward -x (D35)
      const yaw = Math.atan2(-fx, -fz);
      const y = walk(w, l.base[0] - fx * 1.2, l.base[1], l.base[2] - fz * 1.2, yaw, 240);
      expect(y, `ladder at ${l.base.join(', ')}`).toBeGreaterThan(l.base[1] + l.height - 0.1);
    }
    disposePhysicsWorld(w);
  });

  it('both ramps can be walked up from the low end', async () => {
    const w = await createWorld(map);
    for (const r of map.ramps) {
      const dx = r.to[0] - r.from[0];
      const dz = r.to[2] - r.from[2];
      const len = Math.hypot(dx, dz);
      const y = walk(
        w,
        r.from[0] - (dx / len) * 0.8,
        r.from[1],
        r.from[2] - (dz / len) * 0.8,
        Math.atan2(-dx, -dz),
        200,
      );
      expect(y, `ramp from ${r.from.join(', ')}`).toBeGreaterThan(r.to[1] - 0.1);
    }
    disposePhysicsWorld(w);
  });
});
