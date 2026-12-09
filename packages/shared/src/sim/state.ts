// Factories and helpers for sim state. Implemented in M0 because every track needs them.
import { BODY, HEALTH, JETPACK } from '../config/player';
import { secToTicks } from '../config/net';
import { DEFAULT_SECONDARY, WEAPONS } from '../config/weapons';
import { GRENADE, KNIFE } from '../config/throwables';
import type { ClassId, SecondaryId, WeaponId, WeaponStats } from '../config/weapons';
import type { PlayerId } from '../protocol/types';
import { cloneV3, v3 } from '../math/vec3';
import type { V3 } from '../math/vec3';
import type { PlayerState, WeaponState } from './types';

/** Full jetpack fuel, in ticks of thrust (JETPACK.fuelSec). */
export const JET_FUEL_TICKS = secToTicks(JETPACK.fuelSec);

const fullAmmo = (w: WeaponId) => ({
  mag: WEAPONS[w].magSize,
  reserve: WEAPONS[w].magSize * WEAPONS[w].spareMags,
});

/** Spawn loadout: primary + secondary (pistol or revolver, s17), each with a full mag and 3 spare mags (doc 09), plus the throwables. */
export function createWeaponState(
  primary: ClassId,
  secondary: SecondaryId = DEFAULT_SECONDARY,
): WeaponState {
  return {
    primary,
    active: 'primary',
    primaryAmmo: fullAmmo(primary),
    pistolAmmo: fullAmmo(secondary),
    secondary,
    specialAmmo: null,
    nextFireTick: 0,
    reloadEndTick: null,
    swapEndTick: null,
    sprintOutEndTick: 0,
    meleeReadyTick: 0,
    adsT: 0,
    shotIndex: 0,
    burstCount: 0,
    fireBufferUntilTick: -1,
    recoilPitch: 0,
    recoilYaw: 0,
    recoilComp: 0,
    recoilFold: 0,
    lastPitch: 0,
    grenades: GRENADE.perLife,
    knives: KNIFE.perLife,
    nextThrowTick: 0,
    flameEndTick: 0,
  };
}

/** A dead player waiting to spawn. Use `spawnPlayer` to bring them in. */
export function createPlayerState(
  id: PlayerId,
  cls: ClassId,
  secondary: SecondaryId = DEFAULT_SECONDARY,
): PlayerState {
  return {
    id,
    cls,
    secondary,
    alive: false,
    pos: v3(),
    vel: v3(),
    yaw: 0,
    pitch: 0,
    grounded: true,
    stance: 'stand',
    sprinting: false,
    moveSlow: 0,
    slideTicks: 0,
    slideCooldownTicks: 0,
    jetFuel: JET_FUEL_TICKS,
    jetTicks: 0,
    jetDelayTicks: 0,
    ladder: -1,
    mantle: null,
    health: HEALTH.maxHealth,
    shield: HEALTH.maxShield,
    lastDamageTick: Number.NEGATIVE_INFINITY,
    spawnProtectedUntilTick: 0,
    prevButtons: 0,
    weapon: createWeaponState(cls, secondary),
    burn: null,
  };
}

/**
 * Resets a player for a new life at `pos`/`yaw` (radians) with the selected class. Mutates `s`.
 * `pos` is on the walking surface; the feet go BODY.skinM above it so the character controller doesn't
 * start inside its skin (it would push the player out ~1e-4 m per tick for ~100 ticks).
 */
export function spawnPlayer(
  s: PlayerState,
  pos: V3,
  yaw: number,
  spawnProtectedUntilTick: number,
): PlayerState {
  s.alive = true;
  s.pos = { x: pos.x, y: pos.y + BODY.skinM, z: pos.z };
  s.vel = v3();
  s.yaw = yaw;
  s.pitch = 0;
  s.grounded = true;
  s.stance = 'stand';
  s.sprinting = false;
  s.moveSlow = 0;
  s.slideTicks = 0;
  s.slideCooldownTicks = 0;
  s.jetFuel = JET_FUEL_TICKS;
  s.jetTicks = 0;
  s.jetDelayTicks = 0;
  s.ladder = -1;
  s.mantle = null;
  s.health = HEALTH.maxHealth;
  s.shield = HEALTH.maxShield;
  s.lastDamageTick = Number.NEGATIVE_INFINITY;
  s.spawnProtectedUntilTick = spawnProtectedUntilTick;
  s.prevButtons = 0;
  s.weapon = createWeaponState(s.cls, s.secondary);
  s.burn = null;
  return s;
}

/** Deep copy (for prediction replay and lag-comp history). */
export function clonePlayerState(s: PlayerState): PlayerState {
  const w = s.weapon;
  return {
    ...s,
    pos: cloneV3(s.pos),
    vel: cloneV3(s.vel),
    mantle: s.mantle
      ? { ...s.mantle, from: cloneV3(s.mantle.from), to: cloneV3(s.mantle.to) }
      : null,
    burn: s.burn ? { ...s.burn } : null,
    weapon: {
      ...w,
      primaryAmmo: { ...w.primaryAmmo },
      pistolAmmo: { ...w.pistolAmmo },
      specialAmmo: w.specialAmmo ? { ...w.specialAmmo } : null,
    },
  };
}

/** True while `s` is burning fuel at `tick` (s15 flamethrower; drives the snapshot flag). */
export function isFlaming(s: PlayerState, tick: number): boolean {
  return s.alive && tick < s.weapon.flameEndTick && heldWeapon(s) === 'flamethrower';
}

/** True while `s` is on fire at `tick` (s15 afterburn; drives the snapshot flag). */
export function isBurning(s: PlayerState, tick: number): boolean {
  return s.alive && s.burn !== null && tick <= s.burn.untilTick;
}

/** True while `s` is burning jetpack fuel (s17; drives the snapshot `jetting` fx bit). */
export function isJetting(s: PlayerState): boolean {
  return s.alive && s.jetTicks > 0;
}

/** The gun currently in hand. */
export function heldWeapon(s: PlayerState): WeaponId {
  const w = s.weapon;
  if (w.active === 'special' && w.specialAmmo) return w.specialAmmo.weapon;
  return w.active === 'pistol' ? w.secondary : w.primary;
}

/**
 * True when gun `id` can aim down sights (s17). The one place ADS is gated per gun: movement (aimed
 * sprint) and the weapon step (ADS progress) both ask here.
 */
export function weaponCanAds(id: WeaponId): boolean {
  return (WEAPONS[id] as WeaponStats).noAds !== true;
}
