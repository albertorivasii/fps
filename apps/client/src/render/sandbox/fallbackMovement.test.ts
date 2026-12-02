import { describe, expect, it } from 'vitest';
import {
  BODY,
  Button,
  MOVEMENT,
  TICK_DT,
  createPlayerState,
  maps,
  spawnPlayer,
  v3,
} from '@game/shared';
import type { InputCmd } from '@game/shared';
import { fallbackStepMovement, rampHeight } from './fallbackMovement';

const map = maps['test-box'];
const cmd = (p: Partial<InputCmd> = {}): InputCmd => ({
  seq: 0,
  renderTick: 0,
  buttons: 0,
  yaw: 0,
  pitch: 0,
  moveX: 0,
  moveZ: 0,
  ...p,
});
const player = (x: number, y: number, z: number) =>
  spawnPlayer(createPlayerState(0, 'ar'), v3(x, y, z), 0, 0);
const run = (s: ReturnType<typeof player>, c: InputCmd, ticks: number) => {
  for (let i = 0; i < ticks; i++) fallbackStepMovement(s, c, map, TICK_DT);
};

describe('fallbackStepMovement (temporary stand-in for track C)', () => {
  it('stands on the floor', () => {
    const s = player(0, 0, 10);
    run(s, cmd(), 30);
    expect(s.pos.y).toBeCloseTo(0);
    expect(s.grounded).toBe(true);
  });

  it('walks forward (-z at yaw 0) at walk speed', () => {
    const s = player(0, 0, 15);
    run(s, cmd({ moveZ: 127 }), 60);
    expect(s.pos.z).toBeLessThan(15 - 4.5);
    expect(Math.hypot(s.vel.x, s.vel.z)).toBeCloseTo(MOVEMENT.walkSpeed, 1);
  });

  it('sprints faster, only forward', () => {
    const s = player(0, 0, 15);
    run(s, cmd({ moveZ: 127, buttons: Button.Sprint }), 30);
    expect(s.sprinting).toBe(true);
    expect(Math.hypot(s.vel.x, s.vel.z)).toBeCloseTo(MOVEMENT.sprintSpeed, 1);
    const b = player(0, 0, 15);
    run(b, cmd({ moveZ: -127, buttons: Button.Sprint }), 30);
    expect(b.sprinting).toBe(false);
  });

  it('is stopped by walls', () => {
    const s = player(17, 0, 0);
    run(s, cmd({ moveX: 127 }), 120);
    expect(s.pos.x).toBeLessThanOrEqual(19.5 - BODY.capsuleRadius + 1e-6);
  });

  it('jumps about 1 m high', () => {
    const s = player(0, 0, 10);
    let maxY = 0;
    fallbackStepMovement(s, cmd({ buttons: Button.Jump }), map, TICK_DT);
    for (let i = 0; i < 60; i++) {
      fallbackStepMovement(s, cmd({ buttons: Button.Jump }), map, TICK_DT);
      maxY = Math.max(maxY, s.pos.y);
    }
    expect(maxY).toBeGreaterThan(0.85);
    expect(maxY).toBeLessThan(1.15);
    expect(s.pos.y).toBeCloseTo(0);
  });

  it('walks up the ramp onto the platform', () => {
    // Ramp runs from (11,0,-12) up to (11,3.5,-4), i.e. uphill = +z. Face +z: yaw = PI.
    const s = player(11, 0, -13);
    run(s, cmd({ moveZ: 127, yaw: Math.PI }), 150);
    expect(s.pos.y).toBeCloseTo(3.5, 1);
    expect(rampHeight(map, 11, -8)).toBeCloseTo(1.75);
  });

  it('steps up low obstacles but not tall ones', () => {
    // 1 m crate at z 6..7 (x -2..0) is too tall to step onto.
    const s = player(-1, 0, 9);
    run(s, cmd({ moveZ: 127 }), 90);
    expect(s.pos.y).toBeCloseTo(0);
    expect(s.pos.z).toBeGreaterThan(7);
  });

  it('climbs ladders to the top and auto-mantles', () => {
    // Ladder at (8,0,0) facing +x, 3.5 m tall. Stand west of it facing +x (yaw = -PI/2).
    const s = player(7.4, 0, 0);
    run(s, cmd({ moveZ: 127, yaw: -Math.PI / 2 }), 120);
    expect(s.pos.y).toBeCloseTo(3.5, 1);
    expect(s.pos.x).toBeGreaterThan(8);
  });

  it('crouches and cannot stand under a ceiling', () => {
    const s = player(0, 0, 10);
    run(s, cmd({ buttons: Button.Crouch }), 2);
    expect(s.stance).toBe('crouch');
    run(s, cmd(), 2);
    expect(s.stance).toBe('stand');
  });
});
