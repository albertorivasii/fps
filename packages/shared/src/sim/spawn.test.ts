// A freshly spawned player must not start inside the character controller's skin: it should be grounded
// and move at full speed from its first tick, with its feet steady (no slow upward nudging).
import { beforeAll, describe, expect, it } from 'vitest';
import { BODY } from '../config';
import { maps } from '../maps';
import { createWorld } from './physics';
import type { PhysicsWorld } from './physics';
import { stepPlayer } from './player';
import { createPlayerState, spawnPlayer } from './state';

let world: PhysicsWorld;
beforeAll(async () => {
  world = await createWorld(maps['test-box']);
});

const input = (t: number, moveZ = 0) => ({
  seq: t,
  renderTick: t,
  buttons: 0,
  yaw: 0,
  pitch: 0,
  moveX: 0,
  moveZ,
});

describe('spawning', () => {
  it('lifts the feet by the controller skin', () => {
    const p = spawnPlayer(createPlayerState(1, 'ar'), { x: 0, y: 0, z: 10 }, 0, 0);
    expect(p.pos.y).toBeCloseTo(BODY.skinM, 9);
  });

  it('a fresh spawn is grounded and stands still with steady feet from tick 1', () => {
    const p = spawnPlayer(createPlayerState(1, 'ar'), { x: 0, y: 0, z: 10 }, 0, 0);
    const ys: number[] = [];
    for (let t = 0; t < 30; t++) {
      stepPlayer(p, input(t), world, t);
      expect(p.grounded, `grounded at tick ${t}`).toBe(true);
      ys.push(p.pos.y);
    }
    // The controller jitters by a fraction of a millimeter around its skin; spawning inside the skin
    // instead made the feet creep up 0.1 mm every tick (3 mm over these 30 ticks).
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(5e-4);
    for (const y of ys) expect(Math.abs(y - BODY.skinM)).toBeLessThan(5e-4);
  });

  it('a fresh spawn walks at the normal rate on tick 1', () => {
    const p = spawnPlayer(createPlayerState(1, 'ar'), { x: 0, y: 0, z: 10 }, 0, 0);
    stepPlayer(p, input(0, 127), world, 0);
    expect(p.grounded).toBe(true);
    expect(p.vel.z).toBeCloseTo(-5.5 / 6, 6); // one tick of ground accel (5.5 m/s in 0.1 s)
    expect(p.pos.z).toBeCloseTo(10 - 5.5 / 6 / 60, 3);
  });
});
