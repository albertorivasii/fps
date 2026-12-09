import { beforeAll, describe, expect, it } from 'vitest';
import { HANDLING, JETPACK, MANTLE, MOVEMENT, WEAPONS } from '../config';
import { MAP_IDS, maps } from '../maps';
import type { MapBrush, MapData } from '../maps/schema';
import { createRng } from '../math/rng';
import { Button } from '../protocol/buttons';
import {
  capsuleBlocked,
  createWorld,
  disposePhysicsWorld,
  initPhysics,
  jetCeilingY,
  lineOfSight,
  perimeterTop,
  raycastWorld,
} from './physics';
import type { PhysicsWorld } from './physics';
import { stepPlayer } from './player';
import {
  JET_RECHARGE_DELAY_TICKS,
  MANTLE_TICKS,
  SLIDE_COOLDOWN_TICKS,
  SLIDE_TICKS,
} from './movement';
import { JET_FUEL_TICKS, clonePlayerState, createPlayerState, spawnPlayer } from './state';
import type { ClassId } from '../config/weapons';
import type { InputCmd, PlayerState } from './types';

const FWD = 127;
/** yaw that looks toward +x / -x / +z / -z. */
const YAW = { px: -Math.PI / 2, nx: Math.PI / 2, pz: Math.PI, nz: 0 };

const floor: MapBrush = { min: [-30, -1, -30], max: [30, 0, 30], material: 'c' };
function mapWith(...brushes: MapBrush[]): MapData {
  return {
    ...maps['test-box'],
    id: 'custom',
    brushes: [floor, ...brushes],
    ramps: [],
    ladders: [],
  };
}
const box = (min: [number, number, number], max: [number, number, number]): MapBrush => ({
  min,
  max,
  material: 'c',
});

function spawn(x: number, y: number, z: number, yaw = 0, cls: ClassId = 'ar'): PlayerState {
  return spawnPlayer(createPlayerState(1, cls), { x, y, z }, yaw, 0);
}

interface Sim {
  p: PlayerState;
  w: PhysicsWorld;
  tick: number;
}
const input = (p: PlayerState, buttons = 0, moveX = 0, moveZ = 0): InputCmd => ({
  seq: 0,
  renderTick: 0,
  buttons,
  yaw: p.yaw,
  pitch: p.pitch,
  moveX,
  moveZ,
});
function run(
  sim: Sim,
  ticks: number,
  buttons = 0,
  moveX = 0,
  moveZ = 0,
  each?: (p: PlayerState) => void,
): void {
  for (let i = 0; i < ticks; i++) {
    stepPlayer(sim.p, input(sim.p, buttons, moveX, moveZ), sim.w, sim.tick++);
    each?.(sim.p);
  }
}
const hspeed = (p: PlayerState) => Math.hypot(p.vel.x, p.vel.z);
const STRAFE_TOP = MOVEMENT.walkSpeed * MOVEMENT.strafeSpeedMult;
const BACK_TOP = MOVEMENT.walkSpeed * MOVEMENT.backSpeedMult;
const DEG = Math.PI / 180;

let box1: PhysicsWorld;
beforeAll(async () => {
  await initPhysics();
  box1 = await createWorld(maps['test-box']);
});

const settle = (sim: Sim) => run(sim, 10);

describe('physics world', () => {
  it('raycasts hit the floor and walls, and cover blocks line of sight', () => {
    const down = raycastWorld(box1, { x: 0, y: 5, z: 0 }, { x: 0, y: -1, z: 0 }, 10);
    expect(down?.dist).toBeCloseTo(5);
    expect(down?.normal.y).toBeCloseTo(1);
    const wall = raycastWorld(box1, { x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, 100);
    expect(wall?.point.x).toBeCloseTo(8); // platform face
    // Cover wall at x in [-12, -11], z in [-8, -2].
    expect(lineOfSight(box1, { x: -15, y: 1.6, z: -5 }, { x: -8, y: 1.6, z: -5 })).toBe(false);
    expect(lineOfSight(box1, { x: -15, y: 3, z: -5 }, { x: -8, y: 3, z: -5 })).toBe(true);
  });

  it('capsuleBlocked detects overlap', () => {
    expect(capsuleBlocked(box1, { x: 0, y: 0.02, z: 0 }, 'stand')).toBe(false);
    expect(capsuleBlocked(box1, { x: 10, y: 0.02, z: 0 }, 'stand')).toBe(true); // inside the platform
  });
});

describe('ground movement', () => {
  it('stands still on the floor', () => {
    const sim = { p: spawn(0, 0, 10), w: box1, tick: 0 };
    run(sim, 60);
    expect(sim.p.grounded).toBe(true);
    expect(sim.p.pos.y).toBeGreaterThanOrEqual(-0.001);
    expect(sim.p.pos.y).toBeLessThan(0.05);
    expect(sim.p.pos.x).toBeCloseTo(0);
  });

  it('walks at 5.5 m/s, reaching top speed in about 0.1 s', () => {
    const sim = { p: spawn(4, 0, 15), w: box1, tick: 0 };
    settle(sim);
    run(sim, 6, 0, 0, FWD);
    expect(hspeed(sim.p)).toBeCloseTo(5.5, 5);
    const z0 = sim.p.pos.z;
    run(sim, 60, 0, 0, FWD);
    expect(z0 - sim.p.pos.z).toBeCloseTo(5.5, 1);
    expect(sim.p.vel.z).toBeCloseTo(-5.5, 5);
  });

  it('stops in about 0.08 s', () => {
    const sim = { p: spawn(4, 0, 15), w: box1, tick: 0 };
    run(sim, 30, 0, 0, FWD);
    run(sim, 5);
    expect(hspeed(sim.p)).toBe(0);
  });

  it.each([
    ['sprint', Button.Sprint, 'ar', MOVEMENT.sprintSpeed],
    ['crouch', Button.Crouch, 'ar', MOVEMENT.crouchSpeed],
    ['ADS', Button.Ads, 'ar', MOVEMENT.walkSpeed * MOVEMENT.adsSpeedMult],
    ['SMG walk', 0, 'smg', MOVEMENT.walkSpeed * 1.05],
    ['sniper walk', 0, 'sniper', MOVEMENT.walkSpeed * 0.92],
  ] as const)('%s speed', (_n, buttons, cls, speed) => {
    const sim = { p: spawn(4, 0, 15, 0, cls), w: box1, tick: 0 };
    run(sim, 40, buttons, 0, FWD);
    expect(hspeed(sim.p)).toBeCloseTo(speed, 5);
  });

  it('sprint only works moving forward within 45 degrees', () => {
    const sim = { p: spawn(0, 0, 10), w: box1, tick: 0 };
    run(sim, 30, Button.Sprint, FWD, FWD);
    expect(sim.p.sprinting).toBe(true);
    run(sim, 30, Button.Sprint, FWD, 0);
    expect(sim.p.sprinting).toBe(false);
    expect(hspeed(sim.p)).toBeCloseTo(STRAFE_TOP, 5);
    run(sim, 5, Button.Sprint, 0, -FWD);
    expect(sim.p.sprinting).toBe(false);
  });

  it('strafe right with +moveX', () => {
    const sim = { p: spawn(0, 0, 10), w: box1, tick: 0 };
    run(sim, 20, 0, FWD, 0);
    expect(sim.p.vel.x).toBeCloseTo(STRAFE_TOP, 5); // yaw 0 looks -z, so right is +x
  });

  it('walls stop you and you slide along them', () => {
    const sim = { p: spawn(17, 0, 0, YAW.px), w: box1, tick: 0 };
    run(sim, 120, 0, 0, FWD);
    expect(sim.p.pos.x).toBeLessThanOrEqual(19.5 - 0.35 + 0.001);
    expect(sim.p.pos.x).toBeGreaterThan(19.5 - 0.35 - 0.05);
    expect(Math.abs(sim.p.vel.x)).toBeLessThan(0.01);
    // Forward-left into the wall (looking +x, left is -z) slides along it.
    const z0 = sim.p.pos.z;
    run(sim, 30, 0, -FWD, FWD);
    expect(sim.p.pos.z).toBeLessThan(z0 - 1);
  });

  it('pitch is clamped to ±89°', () => {
    const p = spawn(0, 0, 10);
    stepPlayer(p, { ...input(p), pitch: 3 }, box1, 0);
    expect(p.pitch).toBeCloseTo((89 * Math.PI) / 180);
  });
});

describe('jump and air', () => {
  it('jumps 1.0 m and lands', () => {
    const sim = { p: spawn(0, 0, 10), w: box1, tick: 0 };
    settle(sim);
    let maxY = 0;
    run(sim, 1, Button.Jump);
    run(sim, 90, 0, 0, 0, (p) => (maxY = Math.max(maxY, p.pos.y)));
    expect(maxY).toBeGreaterThan(MOVEMENT.jumpHeight - 0.05);
    expect(maxY).toBeLessThan(MOVEMENT.jumpHeight + 0.05);
    expect(sim.p.grounded).toBe(true);
  });

  it('holding jump does not bunny hop', () => {
    const sim = { p: spawn(0, 0, 10), w: box1, tick: 0 };
    settle(sim);
    run(sim, 120, Button.Jump);
    expect(sim.p.grounded).toBe(true);
    expect(sim.p.pos.y).toBeLessThan(0.05);
  });

  it('air control is weaker than ground control', () => {
    const sim = { p: spawn(0, 0, 10), w: box1, tick: 0 };
    settle(sim);
    run(sim, 1, Button.Jump);
    run(sim, 6, 0, FWD, 0);
    const air = hspeed(sim.p);
    expect(air).toBeGreaterThan(0);
    expect(air).toBeLessThan(5.5 * 0.5);
  });
});

// "Ice skates" regression tests (session 5). Bounds, not pinned values: they hold while the tuning in
// config/player.ts stays in the grounded range, and fail if drift or glide comes back.
describe('grounded feel: stopping, turning, reversing', () => {
  let flat: PhysicsWorld;
  beforeAll(async () => {
    flat = await createWorld(mapWith());
  });
  const at = (x = 0, z = 0): Sim => ({ p: spawn(x, 0, z), w: flat, tick: 0 });
  /** Steps until `done` and returns the number of ticks (cap 300). */
  function until(sim: Sim, done: (p: PlayerState) => boolean, buttons = 0, mx = 0, mz = 0): number {
    let n = 0;
    while (!done(sim.p) && n < 300) {
      run(sim, 1, buttons, mx, mz);
      n++;
    }
    return n;
  }

  it.each([
    ['walk', 0, 6, 0.25],
    ['sprint', Button.Sprint, 8, 0.45],
  ] as const)('releasing the keys from a %s stops dead', (_n, buttons, maxTicks, maxDist) => {
    const sim = at(0, 20);
    run(sim, 60, buttons, 0, FWD);
    const z0 = sim.p.pos.z;
    const ticks = until(sim, (p) => hspeed(p) === 0);
    expect(ticks).toBeLessThanOrEqual(maxTicks);
    expect(z0 - sim.p.pos.z).toBeLessThan(maxDist);
    // And stays there: no creep afterwards.
    const rest = { ...sim.p.pos };
    run(sim, 30);
    expect(sim.p.pos.x).toBe(rest.x);
    expect(sim.p.pos.z).toBe(rest.z);
  });

  it('a 90 degree turn on the keys sheds the old direction, with no residual drift', () => {
    const sim = at(0, 20);
    run(sim, 60, 0, 0, FWD); // moving -z
    const z0 = sim.p.pos.z;
    const ticks = until(sim, (p) => p.vel.z === 0, 0, FWD, 0); // now strafe right (+x)
    expect(ticks).toBeLessThanOrEqual(8); // was 9 with the old single move-toward
    expect(z0 - sim.p.pos.z).toBeLessThan(0.25); // was 0.34 m
    run(sim, 10, 0, FWD, 0);
    expect(Math.abs(sim.p.vel.z)).toBe(0);
    expect(sim.p.vel.x).toBeCloseTo(STRAFE_TOP, 9);
    const z1 = sim.p.pos.z;
    run(sim, 30, 0, FWD, 0);
    expect(sim.p.pos.z).toBeCloseTo(z1, 4); // only character-controller skin noise (~1e-6 m)
  });

  it('a 90 degree mouse flick while holding forward turns the velocity with it', () => {
    const sim = at(0, 20);
    run(sim, 60, 0, 0, FWD);
    const z0 = sim.p.pos.z;
    sim.p.yaw = YAW.px;
    run(sim, 8, 0, 0, FWD);
    expect(Math.abs(sim.p.vel.z)).toBeLessThan(1e-9);
    expect(sim.p.vel.x).toBeCloseTo(MOVEMENT.walkSpeed, 9);
    expect(z0 - sim.p.pos.z).toBeLessThan(0.25);
  });

  it('strafing and backpedalling are slower than moving forward; diagonals blend', () => {
    const back = at();
    run(back, 40, 0, 0, -FWD);
    expect(hspeed(back.p)).toBeCloseTo(BACK_TOP, 5);
    expect(back.p.vel.z).toBeGreaterThan(0);
    const diag = at();
    run(diag, 40, 0, FWD, FWD);
    const expected =
      MOVEMENT.walkSpeed * Math.hypot(Math.SQRT1_2, Math.SQRT1_2 * MOVEMENT.strafeSpeedMult);
    expect(hspeed(diag.p)).toBeCloseTo(expected, 5);
    expect(expected).toBeLessThan(MOVEMENT.walkSpeed);
    expect(expected).toBeGreaterThan(STRAFE_TOP);
  });

  it('reversing a strafe brakes to a stop first, then costs top speed for a moment', () => {
    const sim = at();
    run(sim, 60, 0, FWD, 0);
    expect(sim.p.vel.x).toBeCloseTo(STRAFE_TOP, 9);
    const x0 = sim.p.pos.x;
    const brakeTicks = until(sim, (p) => p.vel.x <= 1e-9, 0, -FWD, 0);
    expect(brakeTicks).toBeLessThanOrEqual(6);
    expect(sim.p.pos.x - x0).toBeLessThan(0.2); // overshoot past the reversal point (was 0.23 m)
    expect(sim.p.moveSlow).toBeGreaterThan(0);
    // 0.1 s later the speed is capped below the strafe top by the move slow...
    run(sim, 6, 0, -FWD, 0);
    expect(-sim.p.vel.x).toBeLessThan(STRAFE_TOP * 0.85);
    expect(-sim.p.vel.x).toBeGreaterThan(STRAFE_TOP * (1 - MOVEMENT.reversalSlow) - 1e-9);
    // ...and it is fully back within the recovery time (plus the braking ticks already spent).
    const recoverTicks = Math.ceil((MOVEMENT.reversalSlow / MOVEMENT.slowRecoverPerSec) * 60);
    run(sim, recoverTicks, 0, -FWD, 0);
    expect(sim.p.moveSlow).toBe(0);
    expect(sim.p.vel.x).toBeCloseTo(-STRAFE_TOP, 9);
  });

  it('a 90 degree turn or a plain start does not trigger the reversal cost', () => {
    const sim = at(0, 20);
    let slow = 0;
    const track = (p: PlayerState) => (slow = Math.max(slow, p.moveSlow));
    run(sim, 30, 0, 0, FWD, track);
    run(sim, 30, 0, FWD, 0, track);
    run(sim, 30, Button.Sprint, 0, FWD, track);
    run(sim, 30, 0, 0, FWD, track);
    expect(slow).toBe(0);
  });

  it('left-right strafe spam is slow: mean lateral speed stays well under walk speed', () => {
    // Half-periods of 0.2 / 0.3 / 0.5 s. Before session 5: 2.78 / 3.69 / 4.44 m/s.
    const mean = (half: number) => {
      const sim = at();
      let sum = 0;
      const n = half * 20;
      for (let i = 0; i < n; i++) {
        run(sim, 1, 0, Math.floor(i / half) % 2 === 0 ? FWD : -FWD, 0);
        sum += Math.abs(sim.p.vel.x);
      }
      return sum / n;
    };
    expect(mean(12)).toBeLessThan(0.45 * MOVEMENT.walkSpeed);
    expect(mean(18)).toBeLessThan(0.58 * MOVEMENT.walkSpeed);
    expect(mean(30)).toBeLessThan(0.68 * MOVEMENT.walkSpeed);
    // Not sluggish either: a committed strafe still moves.
    expect(mean(30)).toBeGreaterThan(0.55 * MOVEMENT.walkSpeed);
  });
});

describe('grounded feel: jumps and landings', () => {
  let flat: PhysicsWorld;
  beforeAll(async () => {
    flat = await createWorld(mapWith());
  });
  const at = (x = 0, z = 0): Sim => ({ p: spawn(x, 0, z), w: flat, tick: 0 });
  const airborne = (sim: Sim, buttons = 0, mx = 0, mz = 0) => {
    let n = 0;
    while (!sim.p.grounded && n++ < 120) run(sim, 1, buttons, mx, mz);
    return n;
  };

  it('landing does not carry momentum: speed is cut and recovers within the slow time', () => {
    const sim = at(0, 25);
    run(sim, 60, Button.Sprint, 0, FWD);
    run(sim, 1, Button.Sprint | Button.Jump, 0, FWD);
    let airSpeed = 0;
    while (!sim.p.grounded) {
      airSpeed = hspeed(sim.p);
      run(sim, 1, Button.Sprint, 0, FWD);
    }
    expect(airSpeed).toBeCloseTo(MOVEMENT.sprintSpeed, 5); // momentum is kept in the air
    expect(hspeed(sim.p)).toBeCloseTo(MOVEMENT.sprintSpeed * (1 - MOVEMENT.landingSlow), 5);
    expect(sim.p.moveSlow).toBe(MOVEMENT.landingSlow);
    run(sim, Math.ceil((MOVEMENT.landingSlow / MOVEMENT.slowRecoverPerSec) * 60) + 1);
    expect(sim.p.moveSlow).toBe(0);
    run(sim, 10, Button.Sprint, 0, FWD);
    expect(hspeed(sim.p)).toBeCloseTo(MOVEMENT.sprintSpeed, 5);
  });

  it('letting go in the air and landing stops within a few centimeters', () => {
    const sim = at(0, 20);
    run(sim, 60, 0, 0, FWD);
    run(sim, 1, Button.Jump, 0, FWD);
    airborne(sim);
    const z0 = sim.p.pos.z;
    run(sim, 6);
    expect(hspeed(sim.p)).toBe(0);
    expect(z0 - sim.p.pos.z).toBeLessThan(0.12);
  });

  it('bunny hopping is slower than sprinting, and chained jumps are lower', () => {
    const sim = at(0, 28);
    run(sim, 60, Button.Sprint, 0, FWD);
    const z0 = sim.p.pos.z;
    const heights: number[] = [];
    let peak = 0;
    let armed = true;
    const TICKS = 180;
    for (let i = 0; i < TICKS; i++) {
      // A fresh press on every tick the player is on the ground (alternating, to make an edge).
      const press: boolean = sim.p.grounded && armed;
      const wasAir = !sim.p.grounded;
      run(sim, 1, Button.Sprint | (press ? Button.Jump : 0), 0, FWD);
      armed = !press;
      peak = Math.max(peak, sim.p.pos.y);
      if (wasAir && sim.p.grounded) {
        heights.push(peak);
        peak = 0;
      }
    }
    const avg = (z0 - sim.p.pos.z) / (TICKS / 60);
    expect(avg).toBeLessThan(MOVEMENT.sprintSpeed * 0.9); // was exactly sprintSpeed: hops were free
    expect(hspeed(sim.p)).toBeLessThanOrEqual(MOVEMENT.sprintSpeed + 1e-9); // and never a gain
    expect(heights.length).toBeGreaterThan(3);
    expect(heights[0]!).toBeGreaterThan(MOVEMENT.jumpHeight - 0.05);
    for (const h of heights.slice(1)) expect(h).toBeLessThan(MOVEMENT.jumpHeight * 0.75);
  });

  it('a jump is a committed arc: air control cannot build or reverse a full strafe', () => {
    // Standing jump, strafe key held the whole way.
    const a = at();
    settle(a);
    run(a, 1, Button.Jump, FWD, 0);
    let top = 0;
    while (!a.p.grounded) {
      top = Math.max(top, hspeed(a.p));
      run(a, 1, 0, FWD, 0);
    }
    expect(top).toBeGreaterThan(1); // some control
    expect(top).toBeLessThan(STRAFE_TOP * 0.95); // was the full 5.5 m/s by landing
    // Strafing right at full speed, jump, hold left: still drifting right on landing.
    const b = at();
    run(b, 60, 0, FWD, 0);
    run(b, 1, Button.Jump, -FWD, 0);
    let last = 0;
    while (!b.p.grounded) {
      last = b.p.vel.x;
      run(b, 1, 0, -FWD, 0);
    }
    expect(last).toBeGreaterThan(0); // was -5.5 m/s (a complete reversal in one jump)
  });

  it('steps and ramps are not landings', async () => {
    const stairs = await createWorld(
      mapWith(box([-2, 0, -4], [2, 0.3, -2]), box([-2, 0, -8], [2, 0.6, -4])),
    );
    const sim = { p: spawn(0, 0, 0), w: stairs, tick: 0 };
    let slow = 0;
    const track = (p: PlayerState) => (slow = Math.max(slow, p.moveSlow));
    run(sim, 70, 0, 0, FWD, track); // up both steps
    expect(sim.p.pos.y).toBeGreaterThan(0.58);
    run(sim, 10); // stop first: turning around at full speed is a reversal, which is not the point here
    sim.p.yaw = YAW.pz;
    run(sim, 80, 0, 0, FWD, track); // back down both steps
    expect(sim.p.pos.y).toBeLessThan(0.05);
    expect(slow).toBe(0);
    disposePhysicsWorld(stairs);
    // The test-box ramp, up and back down.
    const ramp = { p: spawn(11, 0, -14, YAW.pz), w: box1, tick: 0 };
    run(ramp, 150, 0, 0, FWD, track);
    expect(ramp.p.pos.y).toBeGreaterThan(3.45);
    run(ramp, 10);
    ramp.p.yaw = YAW.nz;
    run(ramp, 150, 0, 0, FWD, track);
    expect(ramp.p.pos.y).toBeLessThan(0.05);
    expect(slow).toBe(0);
  });
});

describe('step-up, crouch, mantle', () => {
  it('walks up a 0.3 m step without jumping but not a 0.6 m one', () => {
    const w = (h: number) => createWorld(mapWith(box([-2, 0, -6], [2, h, -2])));
    return Promise.all([w(0.3), w(0.6)]).then(([low, high]) => {
      const a = { p: spawn(0, 0, 0), w: low, tick: 0 };
      run(a, 50, 0, 0, FWD); // ~4.5 m: onto the 4 m deep step, not off the far side
      expect(a.p.pos.y).toBeGreaterThan(0.28);
      expect(a.p.pos.z).toBeLessThan(-2);
      const b = { p: spawn(0, 0, 0), w: high, tick: 0 };
      run(b, 90, 0, 0, FWD);
      expect(b.p.pos.y).toBeLessThan(0.05);
      expect(b.p.pos.z).toBeGreaterThan(-2);
      disposePhysicsWorld(low);
      disposePhysicsWorld(high);
    });
  });

  // Before session 5 a 0.3-0.4 m step took 71 ticks for these 5 m: the capsule rides up the step edge
  // over several ticks, and the wall clamp zeroed the velocity on each of them (speed fell to 0.2 m/s).
  it.each([0.1, 0.2, 0.3, 0.4])('a %f m step does not stall the player', async (h) => {
    const w = await createWorld(mapWith(box([-2, 0, -12], [2, h, -2])));
    const sim = { p: spawn(0, 0, 0), w, tick: 0 };
    let ticks = 0;
    let slowest = Infinity;
    while (sim.p.pos.z > -5 && ticks < 200) {
      run(sim, 1, 0, 0, FWD);
      if (++ticks > 10) slowest = Math.min(slowest, hspeed(sim.p));
    }
    expect(ticks).toBeLessThanOrEqual(63); // flat ground: 58
    expect(slowest).toBeGreaterThan(2);
    expect(sim.p.pos.y).toBeCloseTo(h + 0.01, 2);
    expect(sim.p.moveSlow).toBe(0);
    disposePhysicsWorld(w);
  });

  it('cannot stand up under a low ceiling', async () => {
    const w = await createWorld(mapWith(box([-2, 1.4, -6], [2, 2, -2])));
    const sim = { p: spawn(0, 0, 0), w, tick: 0 };
    run(sim, 120, Button.Crouch, 0, FWD);
    expect(sim.p.pos.z).toBeLessThan(-2.5);
    run(sim, 5);
    expect(sim.p.stance).toBe('crouch');
    run(sim, 90, 0, 0, FWD); // walk out the far side
    expect(sim.p.stance).toBe('stand');
    disposePhysicsWorld(w);
  });

  it('mantles a 1.2 m ledge in 0.35 s', async () => {
    const w = await createWorld(mapWith(box([-2, 0, -4], [2, 1.2, -1])));
    const sim = { p: spawn(0, 0, 0), w, tick: 0 };
    run(sim, 40, 0, 0, FWD); // walk into it
    expect(sim.p.pos.z).toBeCloseTo(-1 + 0.35, 1);
    run(sim, 1, Button.Jump, 0, FWD);
    expect(sim.p.mantle).not.toBeNull();
    run(sim, MANTLE_TICKS, 0, 0, FWD);
    expect(sim.p.mantle).toBeNull();
    expect(sim.p.pos.y).toBeGreaterThan(1.19);
    expect(sim.p.pos.z).toBeLessThan(-1);
    run(sim, 10);
    expect(sim.p.grounded).toBe(true);
    expect(sim.p.pos.y).toBeGreaterThan(1.19);
    disposePhysicsWorld(w);
  });

  it('does not mantle a 2 m wall or a 0.3 m step', async () => {
    const tall = await createWorld(mapWith(box([-2, 0, -4], [2, 2, -1])));
    const sim = { p: spawn(0, 0, 0), w: tall, tick: 0 };
    run(sim, 40, 0, 0, FWD);
    run(sim, 1, Button.Jump, 0, FWD);
    expect(sim.p.mantle).toBeNull();
    disposePhysicsWorld(tall);
    const low = await createWorld(mapWith(box([-2, 0, -4], [2, 0.3, -1])));
    const s2 = { p: spawn(0, 0, 0), w: low, tick: 0 };
    run(s2, 1, Button.Jump, 0, FWD);
    expect(s2.p.mantle).toBeNull();
    disposePhysicsWorld(low);
  });

  it('holding jump in the air mantles a ledge that is out of reach from the ground', async () => {
    const w = await createWorld(mapWith(box([-2, 0, -4], [2, 1.9, -1])));
    const sim = { p: spawn(0, 0, 0), w, tick: 0 };
    run(sim, 40, 0, 0, FWD); // against the 1.9 m wall
    run(sim, 1, Button.Jump, 0, FWD);
    expect(sim.p.mantle).toBeNull(); // 1.9 m > 1.6 m from the ground: this is a jump
    let ticks = 0;
    while (!sim.p.mantle && ticks++ < 30) run(sim, 1, Button.Jump, 0, FWD);
    expect(sim.p.mantle).not.toBeNull();
    run(sim, MANTLE_TICKS + 10, 0, 0, FWD);
    expect(sim.p.pos.y).toBeGreaterThan(1.89);
    expect(sim.p.grounded).toBe(true);
    disposePhysicsWorld(w);
  });
});

describe('ladders and ramps (test-box)', () => {
  it('climbs the ladder and auto-mantles onto the platform', () => {
    const sim = { p: spawn(7.5, 0, 0, YAW.px), w: box1, tick: 0 };
    settle(sim);
    run(sim, 1, 0, 0, FWD);
    expect(sim.p.ladder).toBe(0);
    let firedWhileBusy = 0;
    let mantled = false;
    for (let i = 0; i < 90; i++) {
      const r = stepPlayer(sim.p, input(sim.p, Button.Fire, 0, FWD), sim.w, sim.tick++);
      // State after the step is what the weapon saw (a mantle can finish mid-step, then firing is fine).
      if (sim.p.ladder >= 0 || sim.p.mantle !== null) firedWhileBusy += r.shots.length;
      if (sim.p.mantle) mantled = true;
    }
    expect(mantled).toBe(true);
    expect(firedWhileBusy).toBe(0); // can't fire on a ladder or while mantling
    run(sim, 40, 0, 0, 0);
    expect(sim.p.ladder).toBe(-1);
    expect(sim.p.mantle).toBeNull();
    expect(sim.p.pos.y).toBeGreaterThan(3.49);
    expect(sim.p.pos.x).toBeGreaterThan(8.3);
    expect(sim.p.grounded).toBe(true);
  });

  it('jumping off the ladder pushes you backward', () => {
    const sim = { p: spawn(7.5, 0, 0, YAW.px), w: box1, tick: 0 };
    settle(sim);
    run(sim, 30, 0, 0, FWD);
    expect(sim.p.ladder).toBe(0);
    const y = sim.p.pos.y;
    expect(y).toBeGreaterThan(1);
    run(sim, 1, Button.Jump);
    expect(sim.p.ladder).toBe(-1);
    run(sim, 60);
    expect(sim.p.pos.x).toBeLessThan(7);
    expect(sim.p.grounded).toBe(true);
  });

  it('climbing down to the floor lets go', () => {
    const sim = { p: spawn(7.5, 0, 0, YAW.px), w: box1, tick: 0 };
    settle(sim);
    run(sim, 20, 0, 0, FWD);
    run(sim, 40, 0, 0, -FWD);
    expect(sim.p.ladder).toBe(-1);
    expect(sim.p.pos.y).toBeLessThan(0.05);
  });

  it('walks up the ramp onto the platform', () => {
    const sim = { p: spawn(11, 0, -14, YAW.pz), w: box1, tick: 0 };
    run(sim, 180, 0, 0, FWD);
    expect(sim.p.pos.y).toBeGreaterThan(3.45);
    expect(sim.p.pos.z).toBeGreaterThan(-4);
    expect(sim.p.grounded).toBe(true);
  });
});

describe('slide', () => {
  let open: PhysicsWorld;
  beforeAll(async () => {
    open = await createWorld(mapWith());
  });

  const SPRINT = Button.Sprint;
  const SLIDE = Button.Sprint | Button.Crouch;
  /** Sprinting forward (-z) at full speed on open floor. */
  function sprinting(cls: ClassId = 'ar'): Sim {
    const sim = { p: spawn(0, 0, 25, 0, cls), w: open, tick: 0 };
    settle(sim);
    run(sim, 30, SPRINT, 0, FWD);
    expect(sim.p.sprinting).toBe(true);
    return sim;
  }
  /** Runs while the slide lasts (crouch + sprint + forward held); returns the ticks it took. */
  function slideOut(sim: Sim, buttons: number = SLIDE, max = 120): number {
    let n = 0;
    while (sim.p.slideTicks > 0 && n < max) {
      run(sim, 1, buttons, 0, FWD);
      n++;
    }
    return n;
  }

  it('starts on a crouch press while sprinting on the ground, with a speed boost', () => {
    const sim = sprinting();
    const before = hspeed(sim.p);
    run(sim, 1, SLIDE, 0, FWD);
    expect(sim.p.slideTicks).toBeGreaterThan(0);
    expect(sim.p.stance).toBe('crouch');
    expect(sim.p.sprinting).toBe(false);
    // Boost on entry (minus one tick of slide friction).
    const boosted = Math.min(before + MOVEMENT.slideBoost, MOVEMENT.slideMaxSpeed);
    expect(hspeed(sim.p)).toBeCloseTo(boosted - MOVEMENT.slideFriction / 60, 5);
    expect(hspeed(sim.p)).toBeGreaterThan(MOVEMENT.sprintSpeed + 1);
  });

  it('does not start when walking, crouching from a stand, in the air, or too slow', () => {
    // Walking (not sprinting).
    const walk = { p: spawn(0, 0, 25), w: open, tick: 0 };
    run(walk, 30, 0, 0, FWD);
    run(walk, 1, Button.Crouch, 0, FWD);
    expect(walk.p.slideTicks).toBe(0);
    expect(walk.p.stance).toBe('crouch');
    // Standing still with sprint held.
    const still = { p: spawn(0, 0, 25), w: open, tick: 0 };
    run(still, 10, SPRINT);
    run(still, 1, SLIDE);
    expect(still.p.slideTicks).toBe(0);
    // Sprint just started: not fast enough yet.
    const early = { p: spawn(0, 0, 25), w: open, tick: 0 };
    settle(early);
    run(early, 3, SPRINT, 0, FWD);
    expect(hspeed(early.p)).toBeLessThan(MOVEMENT.slideMinSpeed);
    run(early, 1, SLIDE, 0, FWD);
    expect(early.p.slideTicks).toBe(0);
    // Mid-air after a sprint jump.
    const air = sprinting();
    run(air, 1, SPRINT | Button.Jump, 0, FWD);
    run(air, 5, SPRINT, 0, FWD);
    expect(air.p.grounded).toBe(false);
    run(air, 1, SLIDE, 0, FWD);
    expect(air.p.slideTicks).toBe(0);
  });

  it('a sniper (slower sprint) can still slide', () => {
    const sim = sprinting('sniper');
    run(sim, 1, SLIDE, 0, FWD);
    expect(sim.p.slideTicks).toBeGreaterThan(0);
  });

  it('peaks at 11 m/s, runs the full 1.6 s over about 11 m, and leaves you crouched while crouch is held', () => {
    const sim = sprinting();
    const z0 = sim.p.pos.z;
    run(sim, 1, SLIDE, 0, FWD);
    // Peak: sprint 7.5 + boost 3.5 = the 11 m/s cap (less one tick of friction).
    const peak = hspeed(sim.p);
    expect(peak).toBeCloseTo(MOVEMENT.slideMaxSpeed - MOVEMENT.slideFriction / 60, 5);
    expect(peak).toBeGreaterThan(10.9);
    let last = peak;
    let n = 1;
    while (sim.p.slideTicks > 0 && n < 120) {
      run(sim, 1, SLIDE, 0, FWD);
      n++;
      expect(hspeed(sim.p)).toBeLessThan(last); // always slowing
      last = hspeed(sim.p);
    }
    // Ends on the timeout, just above the end speed (11 - 5 * 1.6 = 3 m/s), not cut short by it.
    expect(n).toBe(SLIDE_TICKS);
    expect(hspeed(sim.p)).toBeGreaterThan(MOVEMENT.slideEndSpeed);
    expect(hspeed(sim.p)).toBeLessThan(3.1);
    // About 11.2 m (11 * 1.6 - 5 * 1.6^2 / 2); D166 was about 9 m.
    const dist = z0 - sim.p.pos.z;
    expect(dist).toBeGreaterThan(10.8);
    expect(dist).toBeLessThan(11.6);
    expect(sim.p.slideCooldownTicks).toBe(SLIDE_COOLDOWN_TICKS);
    // Still holding crouch and sprint: stays crouched, no stance flicker, crouch-walk speed.
    run(sim, 30, SLIDE, 0, FWD, (p) => expect(p.stance).toBe('crouch'));
    expect(hspeed(sim.p)).toBeCloseTo(MOVEMENT.crouchSpeed, 5);
    // A fresh sprint press stands you up and sprints again.
    run(sim, 1, Button.Crouch, 0, FWD);
    run(sim, 30, SLIDE, 0, FWD);
    expect(sim.p.stance).toBe('stand');
    expect(sim.p.sprinting).toBe(true);
  });

  it('never lasts longer than slideMaxSec', () => {
    expect(SLIDE_TICKS).toBe(Math.round(MOVEMENT.slideMaxSec * 60));
    const sim = sprinting();
    run(sim, 1, SLIDE, 0, FWD);
    expect(slideOut(sim)).toBeLessThanOrEqual(SLIDE_TICKS - 1);
  });

  it('keeps sliding after crouch is released (D166)', () => {
    const sim = sprinting();
    run(sim, 10, SLIDE, 0, FWD);
    run(sim, 20, SPRINT, 0, FWD); // crouch let go
    expect(sim.p.slideTicks).toBeGreaterThan(0);
    expect(sim.p.stance).toBe('crouch');
    // Ends on its own, then stands up because crouch isn't held.
    slideOut(sim, SPRINT);
    run(sim, 1, SPRINT, 0, FWD);
    expect(sim.p.stance).toBe('stand');
  });

  it('a second crouch press cancels the slide: stand up, keep the speed (D166)', () => {
    const sim = sprinting();
    run(sim, 10, SLIDE, 0, FWD);
    run(sim, 5, SPRINT, 0, FWD);
    const speed = hspeed(sim.p);
    run(sim, 1, SLIDE, 0, FWD); // press again
    expect(sim.p.slideTicks).toBe(0);
    expect(sim.p.stance).toBe('stand');
    expect(sim.p.slideCooldownTicks).toBe(SLIDE_COOLDOWN_TICKS);
    // Straight back to sprint speed: no crouch-speed drop (the ground cap trims the extra).
    expect(hspeed(sim.p)).toBeGreaterThanOrEqual(MOVEMENT.sprintSpeed - 1e-6);
    expect(hspeed(sim.p)).toBeLessThanOrEqual(speed);
    // Keeps holding crouch + sprint after the cancel: stays standing and sprints.
    run(sim, 20, SLIDE, 0, FWD);
    expect(sim.p.stance).toBe('stand');
    expect(sim.p.sprinting).toBe(true);
  });

  it('cancelling with crouch alone (toggle-mode pulse) also stands you up', () => {
    const sim = sprinting();
    run(sim, 1, SLIDE, 0, FWD);
    run(sim, 10, 0, 0, FWD);
    run(sim, 1, Button.Crouch, 0, FWD);
    run(sim, 1, 0, 0, FWD);
    expect(sim.p.slideTicks).toBe(0);
    expect(sim.p.stance).toBe('stand');
  });

  it('steers only a little', () => {
    const sim = sprinting();
    run(sim, 1, SLIDE, 0, FWD);
    // Hard right strafe for 0.5 s: the velocity turns by at most slideSteerDegPerSec * 0.5.
    run(sim, 30, SLIDE, FWD, 0);
    const turned = Math.atan2(sim.p.vel.x, -sim.p.vel.z) / DEG;
    expect(turned).toBeGreaterThan(0);
    expect(turned).toBeLessThanOrEqual(MOVEMENT.slideSteerDegPerSec * (31 / 60) + 1e-6);
  });

  it('a slide-jump keeps the slide speed and stands up', () => {
    const sim = sprinting();
    run(sim, 6, SLIDE, 0, FWD);
    const speed = hspeed(sim.p);
    run(sim, 1, SLIDE | Button.Jump, 0, FWD);
    expect(sim.p.slideTicks).toBe(0);
    expect(sim.p.grounded).toBe(false);
    expect(sim.p.vel.y).toBeCloseTo(MOVEMENT.jumpVelocity - MOVEMENT.gravity / 60, 5);
    expect(sim.p.stance).toBe('stand');
    expect(hspeed(sim.p)).toBeGreaterThan(speed - 0.1);
    expect(hspeed(sim.p)).toBeGreaterThan(MOVEMENT.sprintSpeed);
  });

  // s17 bug: air control pulled every jump back toward the ground top speed (walk, sprint, or crouch
  // speed with crouch still held) at 5.5 m/s^2, so a slide-jump lost ~3 m/s before it landed.
  it.each([
    ['sprint + crouch held', SLIDE, SLIDE],
    ['crouch still held, sprint let go', SLIDE, Button.Crouch],
    ['sprint held', SPRINT, SPRINT],
    ['nothing but forward', 0, 0],
  ] as const)(
    'a slide-jump keeps the slide speed through the whole jump (%s)',
    (_n, slideButtons, airButtons) => {
      const sim = sprinting();
      run(sim, 1, SLIDE, 0, FWD);
      run(sim, 6, slideButtons, 0, FWD);
      const atJump = hspeed(sim.p);
      expect(atJump).toBeGreaterThan(10);
      run(sim, 1, slideButtons | Button.Jump, 0, FWD);
      let airTicks = 0;
      run(sim, 60, airButtons, 0, FWD, (p) => {
        if (p.grounded) return;
        airTicks++;
        // No air drag: the speed at the jump moment is kept until the landing.
        expect(hspeed(p)).toBeCloseTo(atJump, 6);
      });
      expect(airTicks).toBeGreaterThan(30);
    },
  );

  it('a slide-jump covers more ground than a sprint-jump', () => {
    const jumpDistance = (slide: boolean): number => {
      const sim = sprinting();
      if (slide) run(sim, 7, SLIDE, 0, FWD);
      const z0 = sim.p.pos.z;
      run(sim, 1, SPRINT | Button.Jump, 0, FWD);
      let n = 0;
      while (!sim.p.grounded && n++ < 120) run(sim, 1, SPRINT, 0, FWD);
      return z0 - sim.p.pos.z;
    };
    const sprintJump = jumpDistance(false);
    const slideJump = jumpDistance(true);
    // Airtime ~0.63 s: sprint 7.5 m/s -> ~4.7 m; slide ~10.4 m/s -> ~6.5 m.
    expect(sprintJump).toBeGreaterThan(4.5);
    expect(slideJump).toBeGreaterThan(sprintJump + 1.5);
  });

  it('steering in the air turns the slide-jump without adding speed', () => {
    const sim = sprinting();
    run(sim, 7, SLIDE, 0, FWD);
    const atJump = hspeed(sim.p);
    run(sim, 1, SLIDE | Button.Jump, 0, FWD);
    run(sim, 20, 0, FWD, FWD); // forward-right
    expect(sim.p.grounded).toBe(false);
    expect(sim.p.vel.x).toBeGreaterThan(0.5); // turned right
    expect(hspeed(sim.p)).toBeLessThanOrEqual(atJump + 1e-9);
    expect(hspeed(sim.p)).toBeGreaterThan(atJump - 1);
    // Pulling back still brakes in the air.
    const before = hspeed(sim.p);
    run(sim, 10, 0, 0, -FWD);
    expect(hspeed(sim.p)).toBeLessThan(before - 0.5);
  });

  it('sliding off a ledge ends the slide in the air', async () => {
    // Raised floor ending at z = 10, 1 m above the main floor.
    const w = await createWorld(mapWith(box([-5, 0, 10], [5, 1, 30])));
    const sim = { p: spawn(0, 1, 17), w, tick: 0 };
    settle(sim);
    run(sim, 30, SPRINT, 0, FWD);
    run(sim, 1, SLIDE, 0, FWD);
    expect(sim.p.slideTicks).toBeGreaterThan(0);
    run(sim, 60, SLIDE, 0, FWD, (p) => {
      if (!p.grounded) expect(p.slideTicks).toBe(0);
    });
    expect(sim.p.pos.y).toBeLessThan(0.5);
    disposePhysicsWorld(w);
  });

  it('has a cooldown between slides', () => {
    const sim = sprinting();
    run(sim, 1, SLIDE, 0, FWD);
    run(sim, 10, SLIDE, 0, FWD);
    run(sim, 1, SPRINT, 0, FWD);
    run(sim, 1, SLIDE, 0, FWD); // second press: cancels the slide, stand
    expect(sim.p.slideCooldownTicks).toBe(SLIDE_COOLDOWN_TICKS);
    run(sim, 1, SPRINT, 0, FWD);
    run(sim, 20, SPRINT, 0, FWD); // back to a full sprint, cooldown still running
    expect(sim.p.sprinting).toBe(true);
    expect(hspeed(sim.p)).toBeGreaterThan(MOVEMENT.slideMinSpeed);
    run(sim, 1, SLIDE, 0, FWD);
    expect(sim.p.slideTicks).toBe(0); // just a crouch
    expect(sim.p.stance).toBe('crouch');
    // After the cooldown, sprint again and slide.
    run(sim, SLIDE_COOLDOWN_TICKS, SPRINT, 0, FWD);
    expect(sim.p.slideCooldownTicks).toBe(0);
    expect(sim.p.sprinting).toBe(true);
    run(sim, 1, SLIDE, 0, FWD);
    expect(sim.p.slideTicks).toBeGreaterThan(0);
  });

  it('holding crouch while sprinting does not start a slide: it takes a press', () => {
    const sim = sprinting();
    run(sim, 1, SLIDE, 0, FWD);
    slideOut(sim);
    run(sim, 60, SLIDE, 0, FWD); // cooldown over, still holding both
    expect(sim.p.slideCooldownTicks).toBe(0);
    expect(sim.p.slideTicks).toBe(0);
    expect(sim.p.stance).toBe('crouch');
  });

  it('respawn clears the slide state', () => {
    const sim = sprinting();
    run(sim, 1, SLIDE, 0, FWD);
    spawnPlayer(sim.p, { x: 0, y: 0, z: 0 }, 0, 0);
    expect(sim.p.slideTicks).toBe(0);
    expect(sim.p.slideCooldownTicks).toBe(0);
  });

  it('is deterministic: replaying the same inputs from a clone matches bit for bit', () => {
    const sim = sprinting();
    const snap = clonePlayerState(sim.p);
    const script = (i: number) =>
      i === 0 ? SLIDE : i < 20 ? SLIDE : i === 20 ? SLIDE | Button.Jump : SPRINT;
    const a = sim.p;
    for (let i = 0; i < 90; i++) {
      const cmd = { ...input(a, script(i), i % 10 < 5 ? 60 : -60, FWD), yaw: i * 0.005 };
      stepPlayer(a, cmd, open, 100 + i);
      stepPlayer(snap, cmd, open, 100 + i);
    }
    expect(snap).toEqual(a);
  });
});

describe('sprint-jump and aiming on the move (s17)', () => {
  let open: PhysicsWorld;
  beforeAll(async () => {
    open = await createWorld(mapWith());
  });
  const SPRINT = Button.Sprint;
  function sprinting(): Sim {
    const sim = { p: spawn(0, 0, 25), w: open, tick: 0 };
    settle(sim);
    run(sim, 30, SPRINT, 0, FWD);
    return sim;
  }

  it('a sprint-jump keeps sprint speed into the air, even with sprint let go', () => {
    for (const air of [SPRINT, 0]) {
      const sim = sprinting();
      run(sim, 1, SPRINT | Button.Jump, 0, FWD);
      expect(sim.p.grounded).toBe(false);
      run(sim, 30, air, 0, FWD, (p) => {
        if (!p.grounded) expect(hspeed(p)).toBeCloseTo(MOVEMENT.sprintSpeed, 6);
      });
    }
  });

  it('aiming while sprint is held is an aimed sprint: gun up, faster than an aimed walk', () => {
    const sim = sprinting();
    expect(sim.p.sprinting).toBe(true);
    run(sim, 40, SPRINT | Button.Ads, 0, FWD);
    expect(sim.p.sprinting).toBe(false);
    expect(sim.p.weapon.adsT).toBe(1);
    const aimedSprint = MOVEMENT.sprintSpeed * MOVEMENT.adsSprintSpeedMult;
    expect(hspeed(sim.p)).toBeCloseTo(aimedSprint, 5);
    expect(aimedSprint).toBeGreaterThan(MOVEMENT.walkSpeed * MOVEMENT.adsSpeedMult + 1.5);
    // Let go of aim: back to a full sprint.
    run(sim, 30, SPRINT, 0, FWD);
    expect(sim.p.sprinting).toBe(true);
    expect(hspeed(sim.p)).toBeCloseTo(MOVEMENT.sprintSpeed, 5);
  });

  it('fires from an aimed sprint without waiting out the whole sprint-out', () => {
    const sim = sprinting();
    let firstShot = -1;
    for (let i = 0; i < 30 && firstShot < 0; i++) {
      const r = stepPlayer(
        sim.p,
        input(sim.p, SPRINT | Button.Ads | Button.Fire, 0, FWD),
        sim.w,
        sim.tick++,
      );
      if (r.shots.length > 0) firstShot = i;
    }
    const sprintOut = Math.round(HANDLING.sprintOutSec * 60);
    expect(firstShot).toBeGreaterThanOrEqual(0);
    expect(firstShot).toBeLessThan(sprintOut);
    expect(firstShot).toBeLessThanOrEqual(
      Math.ceil(HANDLING.adsSkipsSprintOutAt * WEAPONS.ar.adsSec * 60),
    );
  });

  it('aims in the air and during a sprint-jump, keeping the jump speed', () => {
    const sim = sprinting();
    run(sim, 1, SPRINT | Button.Jump, 0, FWD);
    run(sim, 20, SPRINT | Button.Ads, 0, FWD);
    expect(sim.p.grounded).toBe(false);
    expect(sim.p.weapon.adsT).toBe(1);
    expect(hspeed(sim.p)).toBeCloseTo(MOVEMENT.sprintSpeed, 6);
  });
});

describe('jetpack (s17; hold to thrust since s18)', () => {
  let open: PhysicsWorld;
  let ledge: PhysicsWorld;
  let tall: PhysicsWorld;
  /** test-box bounds (±20) closed by perimeter walls `h` tall. */
  const walls = (h: number): MapBrush[] => [
    box([-20, 0, -20], [20, h, -19.5]),
    box([-20, 0, 19.5], [20, h, 20]),
    box([-20, 0, -20], [-19.5, h, 20]),
    box([19.5, 0, -20], [20, h, 20]),
  ];
  beforeAll(async () => {
    open = await createWorld(mapWith(...walls(10)));
    // A 3 m platform ending at z = 10.
    ledge = await createWorld(mapWith(...walls(10), box([-5, 0, 10], [5, 3, 19.5])));
    // A 3.5 m roof (the highest platform height on the maps) to test the height cap from.
    tall = await createWorld(mapWith(...walls(10), box([-5, 0, -5], [5, 3.5, 5])));
  });

  it('the jet ceiling is maxFeetY, lowered on maps with low perimeter walls', () => {
    expect(open.jetCeilingY).toBe(JETPACK.maxFeetY);
    expect(jetCeilingY(mapWith(...walls(5)))).toBe(5 - JETPACK.perimeterClearanceM);
    for (const id of MAP_IDS) {
      const top = perimeterTop(maps[id]);
      const ceiling = jetCeilingY(maps[id]);
      // Nobody can mantle onto (or fly over) the edge of the map.
      expect(ceiling + MANTLE.maxHeight, id).toBeLessThan(top);
      if (id !== 'test-box') expect(ceiling, id).toBe(JETPACK.maxFeetY);
    }
  });

  const J = Button.Jump;
  const standing = (w = open, x = 0, y = 0, z = 0): Sim => {
    const sim = { p: spawn(x, y, z), w, tick: 0 };
    settle(sim);
    return sim;
  };
  /** Jump on step 0, then hold jump on steps [from, to) (a fresh press at `from`). */
  const jumpThenHold =
    (from: number, to: number) =>
    (i: number): number =>
      i === 0 || (i >= from && i < to) ? J : 0;
  /** Runs `ticks` steps with `buttons(i)`; returns the peak feet height and the thrust ticks. */
  function script(
    sim: Sim,
    ticks: number,
    buttons: (i: number) => number,
    moveZ = 0,
  ): { peak: number; thrust: number } {
    let peak = sim.p.pos.y;
    let thrust = 0;
    for (let i = 0; i < ticks; i++) {
      run(sim, 1, buttons(i), 0, moveZ);
      peak = Math.max(peak, sim.p.pos.y);
      if (sim.p.jetTicks > 0) thrust++;
    }
    return { peak, thrust };
  }

  it('respects a low perimeter: thrust stops short of it', async () => {
    const w = await createWorld(mapWith(...walls(5)));
    const { peak } = script(standing(w), 200, jumpThenHold(19, 200));
    expect(peak).toBeLessThanOrEqual(w.jetCeilingY + 1e-6);
    disposePhysicsWorld(w);
  });

  it('spawns with a full tank: 1.2 s of thrust', () => {
    const p = spawn(0, 0, 0);
    expect(p.jetFuel).toBe(JET_FUEL_TICKS);
    expect(JET_FUEL_TICKS).toBe(Math.round(JETPACK.fuelSec * 60));
  });

  it('holding jump through the ground jump does not thrust: it takes a fresh press in the air', () => {
    const sim = standing();
    const held = script(sim, 120, (i) => (i < 100 ? J : 0));
    expect(held.thrust).toBe(0);
    expect(held.peak).toBeCloseTo(1.0, 1);
    expect(sim.p.jetFuel).toBe(JET_FUEL_TICKS);
  });

  it('thrust lasts exactly as long as jump is held, and stops on release', () => {
    const sim = standing();
    run(sim, 1, J);
    run(sim, 18, 0);
    run(sim, 1, J); // fresh press near the top of the jump
    expect(sim.p.jetTicks).toBe(2); // started and thrusted this step
    run(sim, 17, J);
    expect(sim.p.jetTicks).toBe(19);
    expect(sim.p.vel.y).toBeCloseTo(JETPACK.riseSpeed, 6); // the climb, not a rocket
    expect(sim.p.jetFuel).toBe(JET_FUEL_TICKS - 18);
    run(sim, 1, 0); // release
    expect(sim.p.jetTicks).toBe(0);
    expect(sim.p.vel.y).toBeLessThan(JETPACK.riseSpeed);
    const fuel = sim.p.jetFuel;
    run(sim, 5, 0);
    expect(sim.p.jetFuel).toBe(fuel); // no thrust, no fuel burned
    // Press and hold again mid-air while fuel remains.
    run(sim, 1, J);
    expect(sim.p.jetTicks).toBeGreaterThan(0);
    expect(sim.p.vel.y).toBeGreaterThanOrEqual(0); // the fall stopped at once
    expect(sim.p.jetFuel).toBe(fuel - 1);
  });

  it('a short hold from the top of a jump: a quick boost of about 1 m', () => {
    const { peak } = script(standing(), 200, jumpThenHold(19, 37)); // 0.3 s
    expect(peak).toBeGreaterThan(1.8);
    expect(peak).toBeLessThan(2.2);
  });

  it('a full tank held from the ground reaches the 4.5 m cap and no higher', () => {
    const apex = standing();
    const fromApex = script(apex, 260, jumpThenHold(19, 200));
    expect(fromApex.peak).toBeLessThanOrEqual(JETPACK.maxFeetY + 1e-6);
    expect(fromApex.peak).toBeGreaterThan(JETPACK.maxFeetY - 0.1);
    expect(fromApex.thrust).toBe(JET_FUEL_TICKS - 1); // the whole tank (the last tick ends it)
    // Held from straight after the jump: still most of the way.
    const { peak } = script(standing(), 260, jumpThenHold(2, 200));
    expect(peak).toBeGreaterThan(3.9);
    expect(peak).toBeLessThanOrEqual(JETPACK.maxFeetY + 1e-6);
    expect(open.jetCeilingY).toBe(JETPACK.maxFeetY);
  });

  it('holding never hovers forever: the tank runs dry and you come down', () => {
    const sim = standing();
    run(sim, 1, J);
    run(sim, 1, 0);
    let n = 0;
    while (n++ < 400 && !(n > 5 && sim.p.grounded)) run(sim, 1, J);
    expect(sim.p.grounded).toBe(true);
    expect(n).toBeLessThan(JET_FUEL_TICKS + 120);
  });

  it('fuel refills on the ground after a short delay; an empty tank does nothing', () => {
    const sim = standing();
    run(sim, 1, J);
    run(sim, 1, 0);
    let n = 0;
    while (sim.p.jetFuel > 0 && n++ < 200) run(sim, 1, J);
    expect(sim.p.jetFuel).toBe(0);
    expect(sim.p.jetTicks).toBe(0);
    // Out of fuel: a fresh press does nothing.
    run(sim, 1, 0);
    run(sim, 1, J);
    expect(sim.p.jetTicks).toBe(0);
    n = 0;
    while (!sim.p.grounded && n++ < 200) run(sim, 1, 0);
    expect(sim.p.grounded).toBe(true);
    // Landed: the delay (counted from the last thrust), then a fast refill.
    run(sim, JET_RECHARGE_DELAY_TICKS + 2, 0);
    expect(sim.p.jetFuel).toBeGreaterThan(0);
    run(sim, Math.ceil(JET_FUEL_TICKS / JETPACK.rechargePerTick) + 2, 0);
    expect(sim.p.jetFuel).toBe(JET_FUEL_TICKS);
  });

  it('the delay holds the refill back right after landing', () => {
    const sim = standing();
    run(sim, 1, J);
    run(sim, 1, 0);
    run(sim, 10, J); // thrust from just after the jump
    let n = 0;
    while (!sim.p.grounded && n++ < 200) run(sim, 1, 0);
    // The delay started at the last thrust tick and only counts down on the ground.
    const before = sim.p.jetFuel;
    expect(before).toBeLessThan(JET_FUEL_TICKS);
    run(sim, 1, 0);
    expect(sim.p.jetFuel).toBe(before);
  });

  it('works after falling off a ledge: the first press in the air thrusts, the fall stops at once', () => {
    const sim = standing(ledge, 0, 3, 11);
    // Walk forward (-z) off the platform's edge at z = 10.
    let n = 0;
    while (sim.p.grounded && n++ < 60) run(sim, 1, 0, 0, FWD);
    run(sim, 8, 0, 0, FWD);
    expect(sim.p.grounded).toBe(false);
    expect(sim.p.vel.y).toBeLessThan(-1);
    run(sim, 1, J, 0, FWD);
    expect(sim.p.jetTicks).toBeGreaterThan(0);
    expect(sim.p.vel.y).toBeGreaterThanOrEqual(0);
    const y = sim.p.pos.y;
    run(sim, 10, J, 0, FWD);
    expect(sim.p.pos.y).toBeGreaterThan(y);
  });

  it('above the cap no thrust starts and no fuel burns', () => {
    const roof = standing(tall, 0, 3.5, 0);
    const roofJump = script(standing(tall, 0, 3.5, 0), 100, (i) => (i === 0 ? J : 0)).peak;
    const roofJet = script(roof, 200, jumpThenHold(19, 120)).peak;
    expect(roofJet).toBeLessThanOrEqual(Math.max(roofJump, JETPACK.maxFeetY) + 1e-6);
    expect(roof.p.jetFuel).toBe(JET_FUEL_TICKS);
  });

  it('jump, press-hold at a wall: mantles onto a 3.5 m roof (the mantle wins)', () => {
    const sim = standing(tall, 0, 0, 5.6); // facing -z, the roof's wall right ahead
    run(sim, 1, J);
    run(sim, 17, 0);
    let n = 0;
    while (!sim.p.mantle && n++ < 90) run(sim, 1, J, 0, FWD);
    expect(sim.p.mantle).not.toBeNull();
    expect(sim.p.jetTicks).toBe(0);
    run(sim, MANTLE_TICKS + 5, 0);
    expect(sim.p.pos.y).toBeGreaterThan(3.45);
  });

  it('steers more in the air while thrusting', () => {
    const drift = (jet: boolean): number => {
      const sim = standing();
      run(sim, 1, J);
      run(sim, 1, 0);
      run(sim, 21, jet ? J : 0, FWD, 0);
      return sim.p.vel.x;
    };
    expect(drift(true)).toBeGreaterThan(drift(false) * 2);
  });

  it('ends on landing, and respawn refills it', () => {
    const sim = standing();
    run(sim, 1, J);
    run(sim, 1, 0);
    run(sim, 1, J);
    expect(sim.p.jetTicks).toBeGreaterThan(0);
    run(sim, 120, J);
    expect(sim.p.grounded).toBe(true);
    expect(sim.p.jetTicks).toBe(0);
    sim.p.jetFuel = 3;
    spawnPlayer(sim.p, { x: 0, y: 0, z: 0 }, 0, 0);
    expect(sim.p.jetFuel).toBe(JET_FUEL_TICKS);
    expect(sim.p.jetTicks).toBe(0);
  });

  it('is deterministic: replaying the same inputs from a clone matches bit for bit', () => {
    const sim = standing();
    const snap = clonePlayerState(sim.p);
    const a = sim.p;
    for (let i = 0; i < 150; i++) {
      const b = i === 0 || (i >= 15 && i < 40) || (i >= 52 && i < 75) ? J : 0;
      const cmd = { ...input(a, b, i % 30 < 15 ? 60 : -60, FWD), yaw: i * 0.01 };
      stepPlayer(a, cmd, open, 100 + i);
      stepPlayer(snap, cmd, open, 100 + i);
    }
    expect(snap).toEqual(a);
  });
});

describe('determinism', () => {
  function scripted(seed: number, w: PhysicsWorld): PlayerState[] {
    const rng = createRng(seed);
    const p = spawn(0, 0, 10);
    const states: PlayerState[] = [];
    const btns = [
      0,
      Button.Jump,
      Button.Sprint,
      Button.Crouch,
      Button.Sprint | Button.Crouch,
      Button.Fire,
      Button.Ads,
      Button.Reload,
      Button.Melee,
    ];
    let yaw = 0;
    for (let t = 0; t < 600; t++) {
      yaw += rng.range(-0.05, 0.05);
      const cmd: InputCmd = {
        seq: t,
        renderTick: t,
        buttons: btns[Math.floor(rng.next() * btns.length)]!,
        yaw,
        pitch: rng.range(-0.3, 0.3),
        moveX: Math.round(rng.range(-127, 127)),
        moveZ: Math.round(rng.range(-60, 127)),
      };
      stepPlayer(p, cmd, w, t);
      states.push(clonePlayerState(p));
    }
    return states;
  }

  it('the same inputs produce bit-identical states, in the same world and in a fresh one', async () => {
    const a = scripted(7, box1);
    const b = scripted(7, box1);
    const fresh = await createWorld(maps['test-box']);
    const c = scripted(7, fresh);
    disposePhysicsWorld(fresh);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
    // Sanity: the script actually moved the player around.
    const last = a[a.length - 1]!;
    expect(Math.hypot(last.pos.x, last.pos.z - 10)).toBeGreaterThan(1);
  });

  it('prediction replay from a cloned state matches the original run', () => {
    const p = spawn(0, 0, 10);
    const cmds: InputCmd[] = Array.from({ length: 120 }, (_, i) => ({
      ...input(p, i % 40 === 0 ? Button.Jump : 0, i % 30 < 15 ? 127 : -127, 127),
      seq: i,
      yaw: i * 0.01,
    }));
    for (let i = 0; i < 60; i++) stepPlayer(p, cmds[i]!, box1, i);
    const snap = clonePlayerState(p);
    for (let i = 60; i < 120; i++) stepPlayer(p, cmds[i]!, box1, i);
    for (let i = 60; i < 120; i++) stepPlayer(snap, cmds[i]!, box1, i);
    expect(snap).toEqual(p);
  });
});
