// Desert Outpost in the real movement sim: the midfield "collapsed wall" connector between the wadi
// and the market can be walked both ways, and it is a dog-leg, not a window between the lanes.
// (Spawns are covered for every registered map by sim/maps.sim.test.ts.)
import { beforeAll, describe, expect, it } from 'vitest';
import { BODY, HITBOX } from '../config/player';
import { createWorld, disposePhysicsWorld, initPhysics, lineOfSight } from '../sim/physics';
import type { PhysicsWorld } from '../sim/physics';
import { stepPlayer } from '../sim/player';
import { createPlayerState, spawnPlayer } from '../sim/state';
import type { PlayerState } from '../sim/types';
import { maps } from './index';

beforeAll(() => initPhysics());

/** Runs toward each waypoint in turn (no jumping, no mantling needed). Returns false if one is not reached. */
function runTo(w: PhysicsWorld, p: PlayerState, points: [number, number][], tick: { t: number }) {
  for (const [x, z] of points) {
    let reached = false;
    for (let i = 0; i < 360 && !reached; i++) {
      const dx = x - p.pos.x,
        dz = z - p.pos.z;
      if (Math.hypot(dx, dz) < 0.25) {
        reached = true;
        break;
      }
      // yaw 0 faces -z, +yaw turns toward -x (D35)
      const yaw = Math.atan2(-dx, -dz);
      stepPlayer(
        p,
        { seq: tick.t, renderTick: tick.t, buttons: 0, yaw, pitch: 0, moveX: 0, moveZ: 127 },
        w,
        tick.t,
      );
      tick.t++;
    }
    if (!reached) return false;
  }
  return true;
}

describe('desert-outpost in the sim', () => {
  const map = maps['desert-outpost'];
  // Up the rock ramp, through the gap in the wall (x = -15 .. -14.4), round the standing fragment.
  const WADI: [number, number] = [-20, 0];
  const south: [number, number][] = [
    [-13.6, 0],
    [-13.6, 3.1],
    [-10.5, 3.2],
  ];
  const north: [number, number][] = [
    [-13.6, 0],
    [-13.6, -3.1],
    [-10.5, -3.2],
  ];

  it.each([
    ['south', south],
    ['north', north],
  ])(
    'a player walks wadi -> market -> wadi through the collapsed wall (%s way round)',
    async (_n, way) => {
      const w = await createWorld(map);
      const p = spawnPlayer(createPlayerState(1, 'ar'), { x: WADI[0], y: -1.5, z: WADI[1] }, 0, 0);
      const tick = { t: 0 };
      expect(runTo(w, p, way, tick), 'into the market').toBe(true);
      expect(p.pos.y).toBeCloseTo(0, 1);
      expect(p.pos.x).toBeGreaterThan(-11);
      // On foot the whole way: about 12 m of path, so well under 5 s at run speed.
      expect(tick.t).toBeLessThan(300);
      expect(
        runTo(w, p, [...way].reverse().slice(1).concat([WADI]), tick),
        'back to the wadi',
      ).toBe(true);
      expect(p.pos.y).toBeCloseTo(-1.5, 1);
      disposePhysicsWorld(w);
    },
  );

  it('the gap is no window: nobody standing in the wadi sees the market spawn behind it', async () => {
    const w = await createWorld(map);
    const eye = BODY.standEyeHeight;
    const spawn = map.spawns.find((s) => s.pos[0] === -11 && s.pos[2] === 1)!;
    expect(spawn).toBeDefined();
    const target = { x: spawn.pos[0], y: spawn.pos[1] + eye, z: spawn.pos[2] };
    for (let x = -26.5; x <= -15.5; x += 0.5)
      // Alongside the wall only (z = -21 .. 21): past its ends the wadi and market were always open.
      for (let z = -20.5; z <= 20.5; z += 0.5)
        expect(lineOfSight(w, { x, y: -1.5 + eye, z }, target), `from ${x}, ${z}`).toBe(false);
    // Straight through the opening at eye height, the standing fragment stops the line.
    expect(lineOfSight(w, { x: -17, y: -0.4 + eye, z: 0 }, { x: -9, y: eye, z: 0 })).toBe(false);
    disposePhysicsWorld(w);
  });
});

describe('desert-outpost mudbrick roof parapets (s16)', () => {
  it('cover a standing player on the roof at least to mid-chest', () => {
    const roofTop = 3.5;
    const midChest = (HITBOX.stand.chestBottom + HITBOX.stand.bodyTop) / 2; // ~1.29 m
    const parapets = maps['desert-outpost'].brushes.filter((b) => b.tags?.includes('parapet'));
    expect(parapets.length).toBeGreaterThanOrEqual(3);
    for (const b of parapets) {
      expect(b.min[1]).toBe(roofTop);
      expect(b.max[1] - roofTop).toBeGreaterThanOrEqual(midChest);
    }
  });

  it('the back gate stands ajar: a player walks through it both ways (s17)', async () => {
    const w = await createWorld(maps['desert-outpost']);
    const p = spawnPlayer(createPlayerState(1, 'ar'), { x: 0.9, y: 0, z: 23 }, 0, 0);
    const tick = { t: 0 };
    expect(runTo(w, p, [[0.9, 29]], tick), 'out through the gate').toBe(true);
    expect(runTo(w, p, [[0.9, 23]], tick), 'back in').toBe(true);
    disposePhysicsWorld(w);
  });
});
