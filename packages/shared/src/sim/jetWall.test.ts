// s20: jetpack thrust into a wall keeps climbing; a wall's top edge is not a ceiling.
import { beforeAll, describe, expect, it } from 'vitest';
import { JETPACK } from '../config';
import { maps } from '../maps';
import type { MapBrush, MapData } from '../maps/schema';
import { Button } from '../protocol/buttons';
import { createWorld, initPhysics } from './physics';
import type { PhysicsWorld } from './physics';
import { stepPlayer } from './player';
import { createPlayerState, spawnPlayer } from './state';
import type { PlayerState } from './types';

const c = (min: [number, number, number], max: [number, number, number]): MapBrush => ({
  min,
  max,
  material: 'c',
});
const perimeter = [
  c([-20, 0, -20], [20, 10, -19.5]),
  c([-20, 0, 19.5], [20, 10, 20]),
  c([-20, 0, -20], [-19.5, 10, 20]),
  c([19.5, 0, -20], [20, 10, 20]),
];
const mapWith = (...brushes: MapBrush[]): MapData => ({
  ...maps['test-box'],
  id: 'custom',
  brushes: [c([-30, -1, -30], [30, 0, 30]), ...perimeter, ...brushes],
  ramps: [],
  ladders: [],
});

beforeAll(() => initPhysics());

interface Trace {
  p: PlayerState;
  vy: number[];
  mantled: boolean;
}
/** Run forward at `yaw`, jump, then (a fresh press after 8 ticks) hold thrust for `ticks`. */
function thrustInto(w: PhysicsWorld, from: [number, number], yaw: number, ticks = 70): Trace {
  const p = spawnPlayer(createPlayerState(1, 'ar'), { x: from[0], y: 0.05, z: from[1] }, yaw, 0);
  let t = 0;
  const step = (b: number) =>
    stepPlayer(
      p,
      { seq: t, renderTick: t, buttons: b, yaw, pitch: 0, moveX: 0, moveZ: 127 },
      w,
      t++,
    );
  for (let i = 0; i < 10; i++) step(0);
  for (let i = 0; i < 3; i++) step(Button.Jump);
  for (let i = 0; i < 8; i++) step(0);
  const vy: number[] = [];
  let mantled = false;
  for (let i = 0; i < ticks && !mantled; i++) {
    step(Button.Jump);
    if (p.mantle) mantled = true;
    else vy.push(p.vel.y);
  }
  return { p, vy, mantled };
}

describe('jetpack against walls (s20)', () => {
  it('pressed against a tall flat wall, thrust keeps climbing at the full rise speed', async () => {
    const w = await createWorld(mapWith(c([-10, 0, -4], [10, 10, -3.5])));
    const r = thrustInto(w, [0, 0], 0, 50);
    expect(r.p.pos.z).toBeCloseTo(-3.5 + 0.35 + 0.01, 1); // against the wall
    expect(r.p.jetTicks).toBeGreaterThan(0);
    // Once up to speed it never drops while sliding up the wall.
    const settled = r.vy.slice(10);
    expect(Math.min(...settled)).toBeCloseTo(JETPACK.riseSpeed, 6);
  });

  it("a wall's top edge (a flush roof lip) doesn't pin you: you keep rising and mantle on", async () => {
    // Desert Outpost mudbrick building, north face of the south wall: roof flush at 3.5 m.
    const w = await createWorld(maps['desert-outpost']);
    const r = thrustInto(w, [-2.35, 8.5], 0);
    expect(r.mantled).toBe(true);
    const climbing = r.vy.slice(r.vy.findIndex((v) => v >= JETPACK.riseSpeed - 1e-9));
    expect(Math.min(...climbing)).toBeCloseTo(JETPACK.riseSpeed, 6);
  });

  it('a real overhang above still stops the climb (it is a ceiling)', async () => {
    // A slab sticking out 1 m from the wall at 3 m.
    const w = await createWorld(
      mapWith(c([-10, 0, -4], [10, 10, -3.5]), c([-10, 3, -3.5], [10, 3.3, -2.5])),
    );
    const r = thrustInto(w, [0, 0], 0, 60);
    expect(r.p.pos.y + 1.8).toBeLessThanOrEqual(3 + 0.02);
  });

  it('flying into a wall at an angle slides along it and still climbs', async () => {
    const w = await createWorld(mapWith(c([-10, 0, -4], [10, 10, -3.5])));
    const r = thrustInto(w, [0, 0], 0.6, 50);
    expect(r.p.pos.x).toBeLessThan(-1); // slid along the wall toward -x
    expect(Math.min(...r.vy.slice(10))).toBeCloseTo(JETPACK.riseSpeed, 6);
  });
});
