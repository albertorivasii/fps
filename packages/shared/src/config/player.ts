// Player tuning (doc 07, D16, D18). The runtime source of truth.
// If you change a number here, update the doc in the same commit.

export const HEALTH = {
  maxShield: 50,
  maxHealth: 100,
  /** Shield starts regenerating this long after the last damage taken. */
  shieldRegenDelaySec: 4.0,
  /** Shield regen per second (empty -> full in 2 s). */
  shieldRegenPerSec: 25,
  /** Health never regenerates; it resets on respawn. */
  healthRegenPerSec: 0,
  fallDamage: false,
} as const;

/**
 * Health packs (doc 09, D169): fixed points from the map JSON (`healthPacks`), walk over to take,
 * only when hurt. Health never regenerates, so they're the only way to get it back before respawn.
 * Walk-over radius and height are the weapon pickups' (`PICKUPS.radiusM` / `heightM`).
 */
export const HEALTH_PACKS = {
  /** Health restored (capped at `HEALTH.maxHealth`). The shield regenerates on its own. */
  heal: 50,
  respawnSec: 30,
  /** Snapshot bits 8..15 of the pickup mask, so a map can hold at most this many. */
  maxPerMap: 8,
  /** Horizontal distance from every player spawn (closer than weapon pickups' 8 m). */
  minSpawnDistanceM: 5,
} as const;

/** Effective HP of a fresh player. */
export const TOTAL_HP = HEALTH.maxShield + HEALTH.maxHealth;

export const MOVEMENT = {
  walkSpeed: 5.5,
  sprintSpeed: 7.5,
  /** Sprint only works when the move direction is within this many degrees of forward. */
  sprintMaxAngleDeg: 45,
  /** Sprint duration is unlimited (Q3 default). */
  sprintUnlimited: true,
  crouchSpeed: 2.75,
  /** Walking while aimed: top speed x this at full ADS (blended by `adsT`). */
  adsSpeedMult: 0.6,
  /**
   * Aimed sprint (s17): Sprint held while aiming keeps the gun up (you can fire, no sprint-out) and
   * moves at sprintSpeed x this at full ADS: 7.5 x 0.75 = 5.6 m/s, about walk speed and well above
   * an aimed walk (3.3 m/s). Blended by `adsT`, so aiming out of a sprint slows you smoothly.
   */
  adsSprintSpeedMult: 0.75,
  /** Sideways (strafe) top speed as a fraction of forward speed. Diagonals blend on an ellipse. */
  strafeSpeedMult: 0.85,
  /** Backpedal top speed as a fraction of forward speed. */
  backSpeedMult: 0.8,
  /** Reach top speed in about this long. */
  accelTimeSec: 0.1,
  /** Stop from top speed in about this long. */
  stopTimeSec: 0.08,
  /** Derived: walkSpeed / accelTimeSec (m/s^2). Speeds you up along the direction you are pushing. */
  groundAccel: 5.5 / 0.1,
  /**
   * Derived: walkSpeed / stopTimeSec (m/s^2). Braking: removes speed when no key is held, and - while a
   * key is held - any ground velocity that is sideways to, or against, the pushed direction.
   */
  groundFriction: 5.5 / 0.08,
  /**
   * Air acceleration is this fraction of ground acceleration. Low: a jump is a committed arc. Air
   * control steers and brakes, but never pulls you down toward your ground top speed: the target
   * speed in the air is the larger of that top speed and your current speed (s17), so a slide-jump
   * or a sprint-jump keeps its speed until you land.
   */
  airControl: 0.1,
  /**
   * Move slow (`PlayerState.moveSlow`, 0..1): a short penalty that cuts top speed by that fraction and
   * recovers at `slowRecoverPerSec`. Landing and reversing direction set it; they never stack past the
   * larger of the two.
   */
  slowRecoverPerSec: 1.0,
  /** Pushing against ground velocity faster than this (m/s) counts as a direction reversal. */
  reversalMinSpeed: 2.0,
  /** Move slow set while reversing (held until the old velocity is braked below reversalMinSpeed). */
  reversalSlow: 0.35,
  /**
   * Hitting the ground faster than this (m/s, downward) counts as a landing.
   * Derived: sqrt(2 * gravity * stepUpHeight), so dropping one step height (0.4 m) is not a landing.
   */
  landingMinFallSpeed: Math.sqrt(2 * 20 * 0.4),
  /** Move slow set on landing; horizontal speed is also cut by this fraction on impact. */
  landingSlow: 0.35,
  /** Jump velocity is scaled by (1 - moveSlow * this): jumps chained off a landing are lower. */
  slowJumpFactor: 1.0,
  jumpHeight: 1.0,
  gravity: 20,
  /** Derived: sqrt(2 * gravity * jumpHeight). */
  jumpVelocity: Math.sqrt(2 * 20 * 1.0),
  stepUpHeight: 0.4,
  /**
   * Slide (s9): press crouch while sprinting on the ground at `slideMinSpeed` or faster. Adds
   * `slideBoost` along the current velocity (up to `slideMaxSpeed`), then loses `slideFriction` m/s
   * per second with only `slideSteerDegPerSec` of steering. Crouch needn't be held. Ends below
   * `slideEndSpeed`, after `slideMaxSec`, on a second crouch press (slide cancel: stand, back to sprint speed;
   * D166), on a jump (momentum kept), or on leaving the ground. From a 7.5 m/s sprint a full slide
   * peaks at 11 m/s and covers about 11 m in 1.6 s (s12; D166 was 9.5 m/s, ~9 m in 1.5 s).
   * Another slide can't start until `slideCooldownSec` after the last one ended.
   */
  sliding: true,
  /** Derived: 85% of sprintSpeed (a sniper's 6.9 m/s sprint still qualifies). */
  slideMinSpeed: 7.5 * 0.85,
  slideBoost: 3.5, // s12 (D166 2.0, D158 1.5)
  slideMaxSpeed: 11, // s12 (D166 9.5, D158 9.0)
  /**
   * Speed lost per second while sliding (m/s^2): 11 -> 3 m/s by the 1.6 s timeout. s12 (D166 4.5,
   * D158 7.0).
   */
  slideFriction: 5,
  slideEndSpeed: 2.75,
  slideMaxSec: 1.6, // D166 (was 1.0)
  slideSteerDegPerSec: 40,
  slideCooldownSec: 1.0,
} as const;

/**
 * Jetpack (s17, Black Ops 3-style thrust jump; everyone has it, it is not a weapon). s18: jump once,
 * then press and HOLD jump in the air: thrust runs for as long as jump is held and fuel lasts, and
 * stops on release. It needs a fresh press in the air (holding through the ground jump does
 * nothing); walking off a ledge, the first press in the air starts it; press-hold again mid-air while
 * fuel remains. While thrusting, the thrust replaces gravity and drives your upward speed to
 * `riseSpeed` at `thrustAccel` (a falling player stops falling at once: a quick boost, then a slow
 * climb), with `airControl` steering. Fuel is counted in ticks of thrust (u8 on the wire):
 * `fuelSec` of continuous hold. Back on the ground (or a ladder, or mantling), after
 * `rechargeDelaySec` it refills `rechargePerTick` ticks of thrust per tick (empty -> full in 0.6 s).
 * A full tank held from the top of a jump climbs about 3.5 m; it reaches the 4.5 m cap from the
 * ground, the same reach as s17's two bursts.
 *
 * Height cap: the thrust never carries your feet above the world's jet ceiling (world y; see
 * `PhysicsWorld.jetCeilingY`): `maxFeetY`, lowered on a map whose perimeter walls are low so the feet
 * stay `perimeterClearanceM` below the lowest perimeter top. The thrust eases off as you near the
 * cap (upward speed limited to what coasts exactly to it) and thrust can't start above it. Every
 * map puts its ground at y = 0 and its highest platforms at 3.5 m (doc 10), so `maxFeetY` is the
 * height of a jump from the highest platform: nothing is reachable with the jetpack that wasn't
 * already reachable by jumping (and mantling) from a roof. The three maps' perimeters are 7 m, so
 * their cap is 4.5 m; test-box (4 m walls) gets 2 m.
 */
export const JETPACK = {
  enabled: true,
  /** Continuous hold a full tank gives (s18; s17: 0.9 s = two 0.45 s bursts). */
  fuelSec: 1.2,
  /** Upward speed the thrust drives you toward (m/s). s18: 3 (s17: 4). */
  riseSpeed: 3,
  /** Upward acceleration while below `riseSpeed` (m/s^2, replaces gravity). s18: 30 (s17: 40). */
  thrustAccel: 30,
  /** Air acceleration while thrusting, as a fraction of ground acceleration (MOVEMENT.airControl 0.1). */
  airControl: 0.3,
  rechargeDelaySec: 0.4,
  /** Ticks of thrust refilled per tick once recharging. */
  rechargePerTick: 2,
  /** The thrust never lifts the feet above this world height (m). */
  maxFeetY: 4.5,
  /**
   * ...nor closer than this below the map's lowest perimeter wall top: more than a mantle's reach
   * (MANTLE.maxHeight 1.6 m), so nobody can mantle onto or fly over the edge of the map.
   */
  perimeterClearanceM: 2,
} as const;

export const BODY = {
  standHeight: 1.8,
  crouchHeight: 1.15,
  standEyeHeight: 1.65,
  crouchEyeHeight: 1.0,
  capsuleRadius: 0.35,
  /**
   * Character-controller skin (proposed by track C): the capsule rests this far above surfaces.
   * Spawns lift the feet by this much so a new player doesn't start inside the skin.
   */
  skinM: 0.01,
} as const;

export const MANTLE = {
  /** Ledge height above the feet that can be mantled. */
  minHeight: 0.5,
  maxHeight: 1.6,
  durationSec: 0.35,
  canFire: false,
  /**
   * Window vault (s12): when a ledge in reach has no standing room on top, but it is a thin sill
   * (wall no deeper than `windowMaxDepth`) under a gap at least `windowMinOpening` tall and a
   * capsule wide, with floor on the far side no more than `windowMaxDrop` below the sill top, the
   * jump vaults you through it, crouched, in `vaultDurationSec`. You land crouched and stand up
   * if there is room.
   */
  windowMaxDepth: 0.6,
  windowMinOpening: 0.8,
  windowMaxDrop: 2.5,
  vaultDurationSec: 0.45,
  /** Client camera only: eye height above the feet while vaulting, so the view stays in the gap. */
  vaultEyeHeight: 0.45,
} as const;

export const LADDER = {
  climbSpeed: 3.5,
  canFire: false,
  canSwap: true,
  /** Jumping off a ladder pushes you backward at this speed (proposed by track S; doc 07 gives no number). */
  jumpOffSpeed: 4,
  /** Half-width of the ladder volume (proposed by track S). */
  halfWidth: 0.4,
  /** How far out from the wall face the ladder volume reaches (proposed by track S). */
  depth: 0.6,
  /** Reaching the top auto-mantles onto the platform. */
  autoMantleAtTop: true,
} as const;

/**
 * Hitboxes (doc 03: "sizes in config/player.ts"). Doc 03 gives no numbers, so these are proposed by track S.
 * Heights are measured from the feet. The body capsule runs from feet + radius to `bodyTop - radius`.
 * Body zone lines (impact height above the feet), used by weapon damage zones:
 * - `legTop` is the waist: a body hit below it is a leg hit (weapon `legMultiplier`, D146).
 * - `chestBottom` is the bottom of the rib cage: a body hit below it (stomach, hips, legs) is a
 *   lower-body hit (weapon `lowerBodyMultiplier`, s12). Placed 45% of the way from the waist to the
 *   shoulders (`bodyTop`) in both stances: 0.85 + 0.45 * 0.60 = 1.12 standing, 0.45 + 0.45 * 0.37
 *   = 0.62 crouched.
 */
export const HITBOX = {
  stand: {
    headCenterY: 1.62,
    headRadius: 0.16,
    bodyRadius: 0.32,
    bodyTop: 1.45,
    legTop: 0.85,
    chestBottom: 1.12,
  },
  crouch: {
    headCenterY: 0.97,
    headRadius: 0.16,
    bodyRadius: 0.32,
    bodyTop: 0.82,
    legTop: 0.45,
    chestBottom: 0.62,
  },
} as const;

/** Crouch is hold by default, with a toggle option in client settings (doc 07). */
export const CROUCH = {
  hipSpreadMult: 0.75,
  canStandWhenBlocked: false,
} as const;

/** Pitch limits for look input (doc 03: inputs are clamped to +/-89 degrees). */
export const LOOK = {
  maxPitchDeg: 89,
} as const;
