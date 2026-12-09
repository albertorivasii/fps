// Throwables (doc 08 "Throwables"): the sticky grenade and the throwing knife. The runtime source
// of truth. If you change a number here, update the doc in the same commit.

/** What a player throws by hand (buttons 12–13). */
export const THROWABLE_KINDS = ['grenade', 'knife'] as const;
export type ThrowableKind = (typeof THROWABLE_KINDS)[number];

/**
 * Every server-simulated projectile: the throwables plus the Rocket Launcher's rocket (s13).
 * Wire index (`Snapshot.projectiles[].kind`) = position in this array. New kinds go at the end.
 */
export const PROJECTILE_KINDS = [...THROWABLE_KINDS, 'rocket'] as const;
export type ProjectileKind = (typeof PROJECTILE_KINDS)[number];

/** Rules every throw shares. */
export const THROW = {
  /** No other throw for this long after one; the gun can't fire for the same time (hands busy). */
  cooldownSec: 0.15,
  /** Fraction of the thrower's velocity the projectile inherits. */
  inheritVelocity: 0.5,
  /** Gravity on projectiles (m/s²), times each kind's `gravityMult`. Players use MOVEMENT.gravity. */
  gravity: 9.81,
  /** At most this many projectiles live at once; past it the oldest one lying stuck is removed. */
  maxLive: 48,
  /** A projectile that falls this far below the map's lowest bound is removed. */
  outOfBoundsBelowM: 10,
} as const;

/** Sticky grenade. */
export const GRENADE = {
  /** Grenades at spawn. Nothing gives more during a life (no pickups). */
  perLife: 1,
  speedMps: 18,
  gravityMult: 1,
  /** Swept radius against player hitboxes (against map geometry it is a point). */
  hitRadiusM: 0.1,
  /** Explodes this long after it sticks to anything (wall, floor or player). */
  fuseSec: 1.6,
  /** A grenade that never touches anything explodes this long after the throw. */
  maxFlightSec: 4,
  /** Blast: `maxDamage` within `innerRadiusM`, linear to `minDamage` at `radiusM`, none beyond. */
  radiusM: 5,
  innerRadiusM: 1.5,
  maxDamage: 200,
  minDamage: 20,
  /** Damage dealt to the player the grenade is stuck to: always lethal (150 HP). */
  stuckDamage: 1000,
  /** Client: flash sphere + light pulse length, and camera shake range for the local player. */
  flashSec: 0.4,
  shakeRangeM: 8,
} as const;

/** Throwing knife. */
export const KNIFE = {
  /** Knives at spawn; also the most you can carry (a picked-up knife never goes over it). */
  perLife: 1,
  maxCarried: 1,
  speedMps: 30,
  /** Lighter arc than the grenade. */
  gravityMult: 0.5,
  /** Swept radius against player hitboxes. */
  hitRadiusM: 0.1,
  /** Any hit on a player kills (one-hit kill, any body part; goes through the shield). */
  damage: 1000,
  /** Stuck in map geometry it stays this long; only the owner can take it back. */
  stuckSec: 20,
  /** The owner takes a stuck knife back by walking within this distance of it (m). */
  pickupRadiusM: 1.2,
  /** A knife still in the air after this long (thrown off the map) is removed. */
  maxFlightSec: 5,
} as const;

/**
 * Rocket fired by the Rocket Launcher (s13, doc 08). Handling and ammo are in `WEAPONS.rocket`.
 * Flies straight (no gravity), explodes on the first wall, floor or player it touches, or in the air
 * after `maxFlightSec`.
 */
export const ROCKET = {
  speedMps: 35,
  gravityMult: 0,
  /** Swept radius against player hitboxes (against map geometry it is a point). */
  hitRadiusM: 0.15,
  maxFlightSec: 3,
  /** The player the rocket hits directly takes this on top of the splash (150 = a full-HP kill). */
  directDamage: 150,
  /**
   * Splash: `maxDamage` within `innerRadiusM`, linear to `minDamage` at `radiusM`, none beyond.
   * Distances are to the victim's body surface, not its core (D202).
   */
  // D202 (D191: 150 within 1.5 m of the core -> 60 at 5 m): a hit at someone's feet, or a step
  // short of them, always kills; 1.8 m of near miss still kills a full-HP player.
  radiusM: 5.5,
  innerRadiusM: 2,
  maxDamage: 175,
  minDamage: 75,
  /** The blast also checks line of sight from this far above the impact (floor / step hits). */
  losLiftM: 0.5,
  /** The shooter takes this fraction of the splash they are caught in. */
  selfDamageMult: 0.5,
  /** Client: explosion flash length and camera-shake range (same look as the grenade). */
  flashSec: 0.4,
  shakeRangeM: 8,
} as const;

export const THROWABLES: Record<
  ThrowableKind,
  { perLife: number; speedMps: number; gravityMult: number; hitRadiusM: number }
> = { grenade: GRENADE, knife: KNIFE };

/** Flight numbers per projectile kind (the server's step reads these). */
export const PROJECTILES: Record<
  ProjectileKind,
  { speedMps: number; gravityMult: number; hitRadiusM: number }
> = { grenade: GRENADE, knife: KNIFE, rocket: ROCKET };
