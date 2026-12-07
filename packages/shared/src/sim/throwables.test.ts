import { describe, expect, it } from 'vitest';
import { GRENADE, KNIFE, THROW } from '../config/throwables';
import { Button } from '../protocol/buttons';
import { createPlayerState, spawnPlayer } from './state';
import { THROW_COOLDOWN_TICKS, stepThrow, throwLaunch } from './throwables';
import type { InputCmd, PlayerState } from './types';
import { eyePos } from './hitbox';

const spawn = (): PlayerState =>
  spawnPlayer(createPlayerState(1, 'ar'), { x: 0, y: 0, z: 0 }, 0, 100);
const cmd = (buttons = 0): InputCmd => ({
  seq: 0,
  renderTick: 0,
  buttons,
  yaw: 0,
  pitch: 0,
  moveX: 0,
  moveZ: 0,
});
/** One throw step with stepPlayer's prevButtons bookkeeping. */
const step = (p: PlayerState, buttons: number, tick: number) => {
  const r = stepThrow(p, cmd(buttons), tick);
  p.prevButtons = buttons;
  return r;
};

describe('stepThrow', () => {
  it('spawns with the per-life counts', () => {
    const p = spawn();
    expect(p.weapon.grenades).toBe(GRENADE.perLife);
    expect(p.weapon.knives).toBe(KNIFE.perLife);
    expect(GRENADE.perLife).toBe(1);
    expect(KNIFE.perLife).toBe(1);
  });

  it('throws on the press edge only, uses up the count, and ends spawn protection', () => {
    const p = spawn();
    expect(step(p, Button.ThrowGrenade, 10)).toBe('grenade');
    expect(p.weapon.grenades).toBe(0);
    expect(p.spawnProtectedUntilTick).toBe(10);
    // Holding the key doesn't throw again; a fresh press with none left does nothing.
    expect(step(p, Button.ThrowGrenade, 40)).toBeNull();
    expect(step(p, 0, 41)).toBeNull();
    expect(step(p, Button.ThrowGrenade, 42)).toBeNull();
    expect(step(p, Button.ThrowKnife, 43)).toBe('knife');
    expect(p.weapon.knives).toBe(0);
  });

  it('grenade wins when both are pressed on the same tick', () => {
    const p = spawn();
    expect(step(p, Button.ThrowGrenade | Button.ThrowKnife, 5)).toBe('grenade');
    expect(p.weapon.knives).toBe(1);
  });

  it('waits THROW.cooldownSec after a throw, and the gun waits as long', () => {
    const p = spawn();
    expect(THROW_COOLDOWN_TICKS).toBe(9);
    expect(step(p, Button.ThrowGrenade, 100)).toBe('grenade');
    expect(p.weapon.nextFireTick).toBe(100 + THROW_COOLDOWN_TICKS);
    step(p, 0, 101);
    expect(step(p, Button.ThrowKnife, 100 + THROW_COOLDOWN_TICKS - 1)).toBeNull();
    step(p, 0, 100 + THROW_COOLDOWN_TICKS);
    expect(step(p, Button.ThrowKnife, 100 + THROW_COOLDOWN_TICKS + 1)).toBe('knife');
  });

  it('cancels a reload (ammo kept)', () => {
    const p = spawn();
    p.weapon.primaryAmmo.mag = 3;
    p.weapon.reloadEndTick = 200;
    expect(step(p, Button.ThrowKnife, 50)).toBe('knife');
    expect(p.weapon.reloadEndTick).toBeNull();
    expect(p.weapon.primaryAmmo.mag).toBe(3);
  });

  it('is blocked while dead, on a ladder, or mantling', () => {
    const dead = spawn();
    dead.alive = false;
    expect(step(dead, Button.ThrowGrenade, 1)).toBeNull();
    const ladder = spawn();
    ladder.ladder = 0;
    expect(step(ladder, Button.ThrowGrenade, 1)).toBeNull();
    const mantle = spawn();
    mantle.mantle = {
      startTick: 0,
      endTick: 20,
      from: { x: 0, y: 0, z: 0 },
      to: { x: 0, y: 1, z: 0 },
    };
    expect(step(mantle, Button.ThrowGrenade, 1)).toBeNull();
    expect(ladder.weapon.grenades + mantle.weapon.grenades + dead.weapon.grenades).toBe(3);
  });

  it('counts reset to perLife on respawn', () => {
    const p = spawn();
    step(p, Button.ThrowGrenade, 1);
    step(p, 0, 2);
    step(p, Button.ThrowKnife, 20);
    expect(p.weapon.grenades + p.weapon.knives).toBe(0);
    spawnPlayer(p, { x: 3, y: 0, z: 3 }, 0, 0);
    expect(p.weapon.grenades).toBe(GRENADE.perLife);
    expect(p.weapon.knives).toBe(KNIFE.perLife);
  });
});

describe('throwLaunch', () => {
  it('starts at the eye along the view and inherits half the player velocity', () => {
    const p = spawn();
    p.vel = { x: 4, y: 0, z: -2 };
    const l = throwLaunch(p, 'grenade');
    expect(l.pos).toEqual(eyePos(p));
    // yaw 0, pitch 0 looks down -z.
    expect(l.vel.x).toBeCloseTo(4 * THROW.inheritVelocity, 9);
    expect(l.vel.y).toBeCloseTo(0, 9);
    expect(l.vel.z).toBeCloseTo(-GRENADE.speedMps - 2 * THROW.inheritVelocity, 9);
    expect(Math.hypot(throwLaunch(spawn(), 'knife').vel.z)).toBeCloseTo(KNIFE.speedMps, 9);
  });
});
