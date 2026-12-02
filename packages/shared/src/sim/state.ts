// Factories and helpers for sim state. Implemented in M0 because every track needs them.
import { HEALTH } from '../config/player';
import { WEAPONS } from '../config/weapons';
import type { ClassId, WeaponId } from '../config/weapons';
import type { PlayerId } from '../protocol/types';
import { cloneV3, v3 } from '../math/vec3';
import type { V3 } from '../math/vec3';
import type { PlayerState, WeaponState } from './types';

const fullAmmo = (w: WeaponId) => ({
  mag: WEAPONS[w].magSize,
  reserve: WEAPONS[w].magSize * WEAPONS[w].spareMags,
});

/** Spawn loadout: primary + pistol, each with a full mag and 3 spare mags (doc 09). */
export function createWeaponState(primary: ClassId): WeaponState {
  return {
    primary,
    active: 'primary',
    primaryAmmo: fullAmmo(primary),
    pistolAmmo: fullAmmo('pistol'),
    nextFireTick: 0,
    reloadEndTick: null,
    swapEndTick: null,
    sprintOutEndTick: 0,
    meleeReadyTick: 0,
    adsT: 0,
    shotIndex: 0,
    burstCount: 0,
    recoilPitch: 0,
    recoilYaw: 0,
  };
}

/** A dead player waiting to spawn. Use `spawnPlayer` to bring them in. */
export function createPlayerState(id: PlayerId, cls: ClassId): PlayerState {
  return {
    id,
    cls,
    alive: false,
    pos: v3(),
    vel: v3(),
    yaw: 0,
    pitch: 0,
    grounded: true,
    stance: 'stand',
    sprinting: false,
    ladder: -1,
    mantle: null,
    health: HEALTH.maxHealth,
    shield: HEALTH.maxShield,
    lastDamageTick: Number.NEGATIVE_INFINITY,
    spawnProtectedUntilTick: 0,
    prevButtons: 0,
    weapon: createWeaponState(cls),
  };
}

/** Resets a player for a new life at `pos`/`yaw` (radians) with the selected class. Mutates `s`. */
export function spawnPlayer(
  s: PlayerState,
  pos: V3,
  yaw: number,
  spawnProtectedUntilTick: number,
): PlayerState {
  s.alive = true;
  s.pos = cloneV3(pos);
  s.vel = v3();
  s.yaw = yaw;
  s.pitch = 0;
  s.grounded = true;
  s.stance = 'stand';
  s.sprinting = false;
  s.ladder = -1;
  s.mantle = null;
  s.health = HEALTH.maxHealth;
  s.shield = HEALTH.maxShield;
  s.lastDamageTick = Number.NEGATIVE_INFINITY;
  s.spawnProtectedUntilTick = spawnProtectedUntilTick;
  s.prevButtons = 0;
  s.weapon = createWeaponState(s.cls);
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
    weapon: { ...w, primaryAmmo: { ...w.primaryAmmo }, pistolAmmo: { ...w.pistolAmmo } },
  };
}

/** The gun currently in hand. */
export function heldWeapon(s: PlayerState): WeaponId {
  return s.weapon.active === 'pistol' ? 'pistol' : s.weapon.primary;
}
