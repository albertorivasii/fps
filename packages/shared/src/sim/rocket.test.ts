// Rocket Launcher (s13): the special-slot map pickup. Flight and damage are the server's
// (apps/server/src/combat/projectiles.ts); here: config, carry counts and the weapon state machine.
import { describe, expect, it } from 'vitest';
import {
  DROP_WEAPON_IDS,
  PICKUPS,
  PROJECTILE_KINDS,
  ROCKET,
  WEAPONS,
  WEAPON_IDS,
  SPECIAL_WEAPON_IDS,
  secToTicks,
  weaponStats,
} from '../config';
import { Button } from '../protocol/buttons';
import { SPECIAL_FULL_ROUNDS, fullSpecialAmmo, giveSpecialAmmo } from './shotgun';
import { clonePlayerState, createPlayerState, heldWeapon, spawnPlayer } from './state';
import type { InputCmd, PlayerState, WeaponStepResult } from './types';
import {
  FIRE_INTERVAL_TICKS,
  SWAP_TICKS,
  activeAmmo,
  currentSpreadDeg,
  reloadTicks,
  stepWeapon,
} from './weapons';

const RL = weaponStats('rocket');

const spawn = (id = 1): PlayerState =>
  spawnPlayer(createPlayerState(id, 'ar'), { x: 0, y: 0, z: 0 }, 0, 0);
const cmd = (buttons = 0): InputCmd => ({
  seq: 0,
  renderTick: 0,
  buttons,
  yaw: 0,
  pitch: 0,
  moveX: 0,
  moveZ: 0,
});
function step(p: PlayerState, tick: number, buttons = 0): WeaponStepResult {
  const c = cmd(buttons);
  const r = stepWeapon(p, c, tick);
  p.prevButtons = c.buttons;
  return r;
}
/** A player holding a freshly picked-up launcher, swap finished. */
function armed(id = 1): PlayerState {
  const p = spawn(id);
  expect(giveSpecialAmmo(p, fullSpecialAmmo(), 0)).toBe(SPECIAL_FULL_ROUNDS);
  p.weapon.swapEndTick = null;
  return p;
}

describe('Rocket Launcher config', () => {
  it('is weapon 5, the special gun, drop kind 4 and projectile kind 2', () => {
    expect(WEAPON_IDS.indexOf('rocket')).toBe(5);
    expect(SPECIAL_WEAPON_IDS[0]).toBe('rocket');
    expect(DROP_WEAPON_IDS).toEqual(['sniper', 'ar', 'smg', 'shotgun', 'rocket', 'flamethrower']);
    expect(PROJECTILE_KINDS).toEqual(['grenade', 'knife', 'rocket']);
  });

  it('carries 1 loaded + 2 spare, 2.5 s reload, 1 s between rockets, 1.5x zoom, 0.9 move speed', () => {
    expect(RL.magSize).toBe(1);
    expect(RL.spareMags).toBe(2);
    expect(SPECIAL_FULL_ROUNDS).toBe(3);
    expect(fullSpecialAmmo()).toEqual({ weapon: 'rocket', mag: 1, reserve: 2 });
    expect(RL.reloadSec).toBe(2.5);
    expect(RL.fireIntervalSec).toBe(1);
    expect(RL.adsZoom).toBe(1.5);
    expect(RL.moveSpeedMult).toBe(0.9);
    expect(RL.projectile).toBe('rocket');
    expect(RL.pellets).toBeUndefined();
  });

  it('rocket flight and blast numbers', () => {
    expect(ROCKET.speedMps).toBe(35);
    expect(ROCKET.gravityMult).toBe(0);
    expect(ROCKET.maxFlightSec).toBe(3);
    expect(ROCKET.directDamage).toBe(150);
    expect(ROCKET.radiusM).toBe(5.5);
    expect(ROCKET.innerRadiusM).toBe(2);
    expect(ROCKET.maxDamage).toBe(175);
    expect(ROCKET.minDamage).toBe(75);
    expect(ROCKET.selfDamageMult).toBe(0.5);
  });

  it('respawns the map pickup 60 s after it is taken', () => {
    expect(PICKUPS.rocket.respawnSec).toBe(60);
    expect(secToTicks(PICKUPS.rocket.respawnSec)).toBe(3600);
  });
});

describe('special slot with the Rocket Launcher', () => {
  it('a new life has no special gun, and the select key does nothing without one', () => {
    const p = spawn();
    expect(p.weapon.specialAmmo).toBeNull();
    step(p, 0, Button.SelectSpecial);
    expect(p.weapon.active).toBe('primary');
    expect(heldWeapon(p)).toBe('ar');
  });

  it('picking it up switches to it (swap time) and keeps the primary and pistol untouched', () => {
    const p = spawn();
    const primary = { ...p.weapon.primaryAmmo };
    const pistol = { ...p.weapon.pistolAmmo };
    p.weapon.reloadEndTick = 500;
    expect(giveSpecialAmmo(p, fullSpecialAmmo(), 100)).toBe(3);
    expect(p.weapon.active).toBe('special');
    expect(heldWeapon(p)).toBe('rocket');
    expect(p.weapon.swapEndTick).toBe(100 + SWAP_TICKS);
    expect(p.weapon.reloadEndTick).toBeNull();
    expect(p.weapon.primaryAmmo).toEqual(primary);
    expect(p.weapon.pistolAmmo).toEqual(pistol);
    expect(activeAmmo(p)).toMatchObject({ mag: 1, reserve: 2 });
    expect(step(p, 101, Button.Fire).shots).toHaveLength(0);
    p.prevButtons = 0;
    expect(step(p, 100 + SWAP_TICKS, Button.Fire).shots).toHaveLength(1);
  });

  it('tops a carried launcher up to 3 rockets, and takes nothing when full', () => {
    const p = armed();
    expect(giveSpecialAmmo(p, fullSpecialAmmo(), 10)).toBe(0);
    p.weapon.specialAmmo = { weapon: 'rocket', mag: 1, reserve: 0 };
    expect(giveSpecialAmmo(p, fullSpecialAmmo(), 10)).toBe(2);
    expect(p.weapon.specialAmmo).toEqual({ weapon: 'rocket', mag: 1, reserve: 2 });
  });

  it('fires one straight rocket shot per pull (no spread), then reloads for 2.5 s', () => {
    const p = armed();
    expect(currentSpreadDeg(p)).toBe(0);
    const r = step(p, 10, Button.Fire);
    expect(r.shots).toHaveLength(1);
    expect(r.shots[0]!.weapon).toBe('rocket');
    expect(r.shots[0]!.pellets).toBeUndefined();
    expect(r.shots[0]!.dir.z).toBeCloseTo(-1, 9);
    expect(p.weapon.specialAmmo).toEqual({ weapon: 'rocket', mag: 0, reserve: 2 });
    expect(step(p, 11, 0).reloadStarted).toBe(true);
    expect(reloadTicks('rocket')).toBe(150);
    for (let t = 12; t < 11 + reloadTicks('rocket'); t++)
      expect(step(p, t, t % 2 ? Button.Fire : 0).shots).toHaveLength(0);
    expect(step(p, 11 + reloadTicks('rocket'), 0).reloadFinished).toBe(true);
    expect(p.weapon.specialAmmo).toEqual({ weapon: 'rocket', mag: 1, reserve: 1 });
  });

  it('three rockets in all, then the launcher is removed and the primary comes back', () => {
    const p = armed();
    let rockets = 0;
    let lastAt = -1;
    let removedAt = -1;
    let t = 10;
    for (; t < 10 + 60 * 10; t++) {
      const r = step(p, t, t % 4 === 0 ? Button.Fire : 0);
      if (r.shots.some((sh) => sh.weapon === 'rocket')) {
        rockets += 1;
        lastAt = t;
      }
      if (p.weapon.specialAmmo === null && removedAt < 0) removedAt = t;
    }
    expect(rockets).toBe(3);
    expect(removedAt).toBe(lastAt + FIRE_INTERVAL_TICKS.rocket);
    expect(FIRE_INTERVAL_TICKS.rocket).toBe(60);
    expect(p.weapon.active).toBe('primary');
    // Class ammo is separate: the AR only lost what it fired after the swap back.
    const arFired = p.weapon.shotIndex - 3;
    expect(p.weapon.primaryAmmo.mag + p.weapon.primaryAmmo.reserve).toBe(
      WEAPONS.ar.magSize * (1 + WEAPONS.ar.spareMags) - arFired,
    );
    p.weapon.swapEndTick = null;
    step(p, t + 1, Button.SelectSpecial);
    expect(p.weapon.active).toBe('primary');
  });

  it('key 3 selects it, and switch-weapon cycles primary → pistol → special → primary', () => {
    const p = armed();
    const press = (t: number, b: number) => {
      p.weapon.swapEndTick = null;
      step(p, t, b);
      step(p, t + 1, 0);
    };
    press(10, Button.SelectPrimary);
    expect(p.weapon.active).toBe('primary');
    press(20, Button.SelectSpecial);
    expect(p.weapon.active).toBe('special');
    press(30, Button.SwitchWeapon);
    expect(p.weapon.active).toBe('primary');
    press(40, Button.SwitchWeapon);
    expect(p.weapon.active).toBe('pistol');
    press(50, Button.SwitchWeapon);
    expect(p.weapon.active).toBe('special');
  });

  it('a shotgun-class player can carry the launcher next to the shotgun', () => {
    const p = spawnPlayer(createPlayerState(2, 'shotgun'), { x: 0, y: 0, z: 0 }, 0, 0);
    expect(giveSpecialAmmo(p, fullSpecialAmmo(), 0)).toBe(3);
    expect(heldWeapon(p)).toBe('rocket');
    expect(p.weapon.primary).toBe('shotgun');
    expect(p.weapon.primaryAmmo).toEqual({ mag: 2, reserve: 10 });
  });

  it('survives a deep copy (prediction replay)', () => {
    const p = armed();
    const c = clonePlayerState(p);
    c.weapon.specialAmmo!.mag = 0;
    expect(p.weapon.specialAmmo!.mag).toBe(1);
  });
});
