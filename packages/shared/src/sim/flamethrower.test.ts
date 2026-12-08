// Flamethrower (s15): the second special-slot map pickup. Config, fuel, the flaming flag and the
// special-slot replacement rule. The flame cone and afterburn are the server's
// (apps/server/src/combat/flame.ts).
import { describe, expect, it } from 'vitest';
import {
  DROP_WEAPON_IDS,
  FLAME,
  PICKUPS,
  SPECIAL_WEAPON_IDS,
  TICK_RATE,
  WEAPON_IDS,
  secToTicks,
  weaponStats,
} from '../config';
import { Button } from '../protocol/buttons';
import { fullSpecialAmmo, giveSpecialAmmo, specialFullRounds } from './shotgun';
import { heldWeapon, isBurning, isFlaming, createPlayerState, spawnPlayer } from './state';
import type { InputCmd, PlayerState, WeaponStepResult } from './types';
import { SWAP_TICKS, stepWeapon } from './weapons';
import { stepThrow } from './throwables';

const FT = weaponStats('flamethrower');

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
/** A player holding a fresh flamethrower, swap finished. */
function armed(id = 1): PlayerState {
  const p = spawn(id);
  expect(giveSpecialAmmo(p, fullSpecialAmmo('flamethrower'), 0)).toBe(100);
  p.weapon.swapEndTick = null;
  return p;
}

describe('Flamethrower config', () => {
  it('is weapon 6, a special gun, drop kind 5, with its own 60 s pad', () => {
    expect(WEAPON_IDS.indexOf('flamethrower')).toBe(6);
    expect(SPECIAL_WEAPON_IDS).toEqual(['rocket', 'flamethrower']);
    expect(DROP_WEAPON_IDS.indexOf('flamethrower')).toBe(5);
    expect(PICKUPS.flamethrower.respawnSec).toBe(60);
  });

  it('holds 100 fuel, no reserve, burns 20 per second (5 s), auto, 0.95 move speed', () => {
    expect(FT.magSize).toBe(100);
    expect(FT.spareMags).toBe(0);
    expect(specialFullRounds('flamethrower')).toBe(100);
    expect(fullSpecialAmmo('flamethrower')).toEqual({
      weapon: 'flamethrower',
      mag: 100,
      reserve: 0,
    });
    expect(FT.fireMode).toBe('auto');
    expect(1 / FT.fireIntervalSec).toBeCloseTo(20);
    expect(FT.magSize * FT.fireIntervalSec).toBeCloseTo(5);
    expect(FT.moveSpeedMult).toBe(0.95);
    expect(FT.adsZoom).toBeLessThanOrEqual(1.1);
    expect(FT.flame).toBe(true);
  });

  it('flame numbers: 8 m, 12 degrees, 4 per tick (240/s) to 50% at 8 m, afterburn 10 per 0.25 s for 2 s', () => {
    expect(FLAME.rangeM).toBe(8);
    expect(FLAME.coneHalfAngleDeg).toBe(12);
    expect(FLAME.damagePerTick * TICK_RATE).toBe(240);
    expect(FLAME.falloffMinMult).toBe(0.5);
    expect(FLAME.afterburnDamage).toBe(10);
    expect(secToTicks(FLAME.afterburnIntervalSec)).toBe(15);
    expect(secToTicks(FLAME.afterburnSec)).toBe(120);
    expect(FLAME.maxParticles).toBeLessThanOrEqual(64);
  });
});

describe('special slot: one gun at a time', () => {
  it('a flamethrower replaces a carried rocket launcher, and switches to it', () => {
    const p = spawn();
    giveSpecialAmmo(p, { weapon: 'rocket', mag: 0, reserve: 1 }, 0);
    p.weapon.active = 'primary';
    expect(giveSpecialAmmo(p, fullSpecialAmmo('flamethrower'), 50)).toBe(100);
    expect(p.weapon.specialAmmo).toEqual({ weapon: 'flamethrower', mag: 100, reserve: 0 });
    expect(p.weapon.active).toBe('special');
    expect(p.weapon.swapEndTick).toBe(50 + SWAP_TICKS);
    expect(heldWeapon(p)).toBe('flamethrower');
  });

  it('a rocket launcher replaces a carried flamethrower, even a full one', () => {
    const p = armed();
    expect(giveSpecialAmmo(p, fullSpecialAmmo('rocket'), 10)).toBe(3);
    expect(p.weapon.specialAmmo).toEqual({ weapon: 'rocket', mag: 1, reserve: 2 });
    expect(heldWeapon(p)).toBe('rocket');
  });

  it('a second flamethrower tops the fuel up to 100 (in the tank), and a full one takes nothing', () => {
    const p = armed();
    expect(giveSpecialAmmo(p, fullSpecialAmmo('flamethrower'), 10)).toBe(0);
    p.weapon.specialAmmo!.mag = 30;
    expect(giveSpecialAmmo(p, fullSpecialAmmo('flamethrower'), 10)).toBe(70);
    expect(p.weapon.specialAmmo).toEqual({ weapon: 'flamethrower', mag: 100, reserve: 0 });
  });
});

describe('fuel and flame', () => {
  it('burns one fuel unit per 3 ticks while held and flames on every tick', () => {
    const p = armed();
    let flamingTicks = 0;
    for (let t = 10; t < 70; t++) if (step(p, t, Button.Fire).flaming) flamingTicks++;
    expect(flamingTicks).toBe(60);
    expect(p.weapon.specialAmmo!.mag).toBe(80); // 20 per second
    expect(isFlaming(p, 69)).toBe(true);
    expect(step(p, 70).flaming).toBe(false);
    expect(isFlaming(p, 70)).toBe(false);
  });

  it('has no recoil, no spread, and never reloads', () => {
    const p = armed();
    for (let t = 10; t < 40; t++) step(p, t, Button.Fire);
    expect(p.weapon.recoilPitch).toBe(0);
    expect(p.weapon.recoilYaw).toBe(0);
    expect(step(p, 40, Button.Reload).reloadStarted).toBe(false);
  });

  it('5 s of fire empties it; then it is removed and the primary comes back up', () => {
    const p = armed();
    let t = 10;
    let flaming = 0;
    for (; t < 10 + 5 * TICK_RATE; t++) if (step(p, t, Button.Fire).flaming) flaming++;
    expect(flaming).toBe(300);
    expect(p.weapon.specialAmmo).toEqual({ weapon: 'flamethrower', mag: 0, reserve: 0 });
    const r = step(p, t, Button.Fire);
    expect(r.flaming).toBe(false);
    expect(p.weapon.specialAmmo).toBeNull();
    expect(p.weapon.active).toBe('primary');
    expect(heldWeapon(p)).toBe('ar');
  });

  it('does not flame while sprinting, swapping or right after a throw', () => {
    const p = armed();
    p.sprinting = true;
    expect(step(p, 10, Button.Fire).flaming).toBe(false);
    p.sprinting = false;
    p.weapon.sprintOutEndTick = 0;
    expect(step(p, 11, Button.Fire).flaming).toBe(true);
    stepThrow(p, cmd(Button.Fire | Button.ThrowGrenade), 11);
    p.prevButtons = Button.Fire | Button.ThrowGrenade;
    expect(step(p, 12, Button.Fire).flaming).toBe(false);
    expect(step(p, 12 + SWAP_TICKS, Button.Fire | Button.SelectPrimary).flaming).toBe(false);
  });

  it('burning is cleared by a respawn', () => {
    const p = armed();
    p.burn = { ownerId: 2, nextTick: 15, untilTick: 120 };
    expect(isBurning(p, 100)).toBe(true);
    expect(isBurning(p, 121)).toBe(false);
    spawnPlayer(p, { x: 0, y: 0, z: 0 }, 0, 0);
    expect(p.burn).toBeNull();
  });
});
