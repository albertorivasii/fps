import { beforeAll, describe, expect, it } from 'vitest';
import { MOVEMENT } from '../config';
import { maps } from '../maps';
import type { MapBrush, MapData } from '../maps/schema';
import { createRng } from '../math/rng';
import { Button } from '../protocol/buttons';
import {
  capsuleBlocked,
  createWorld,
  disposePhysicsWorld,
  initPhysics,
  lineOfSight,
  raycastWorld,
} from './physics';
import type { PhysicsWorld } from './physics';
import { stepPlayer } from './player';
import { MANTLE_TICKS } from './movement';
import { clonePlayerState, createPlayerState, spawnPlayer } from './state';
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
    expect(hspeed(sim.p)).toBeCloseTo(5.5, 5);
    run(sim, 5, Button.Sprint, 0, -FWD);
    expect(sim.p.sprinting).toBe(false);
  });

  it('strafe right with +moveX', () => {
    const sim = { p: spawn(0, 0, 10), w: box1, tick: 0 };
    run(sim, 20, 0, FWD, 0);
    expect(sim.p.vel.x).toBeGreaterThan(5); // yaw 0 looks -z, so right is +x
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
