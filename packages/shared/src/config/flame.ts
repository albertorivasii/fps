// Flamethrower flame and afterburn (doc 08 "Flamethrower", s15). The runtime source of truth.
// Handling and fuel are in `WEAPONS.flamethrower` (config/weapons.ts). If you change a number here,
// update the doc in the same commit.

export const FLAME = {
  /** Reach of the flame from the shooter's eye (m). */
  rangeM: 8,
  /** Half-angle of the flame cone around the aim (degrees). */
  coneHalfAngleDeg: 12,
  /**
   * Damage per 60 Hz tick to every player in the cone (360/s), before falloff. s18: 4 -> 6 (a 150 HP
   * player dies in ~0.42 s at the muzzle, ~0.82 s at 8 m).
   */
  damagePerTick: 6,
  /** Damage multiplier at `rangeM`; linear from 1 at the muzzle. */
  falloffMinMult: 0.5,
  /** A player touched by the flame burns for this long (refreshed while in the flame, never stacked). */
  afterburnSec: 1.5,
  /** Afterburn: `afterburnDamage` every `afterburnIntervalSec` (s18: 4 per 0.5 s = 12 over 1.5 s; was 80). */
  afterburnIntervalSec: 0.5,
  afterburnDamage: 4,
  /** Flame and afterburn hitConfirm / damaged events are batched per victim over this long. */
  eventBatchSec: 0.1,
  /** Client: flame particles per flamethrower (one pooled draw call each). */
  maxParticles: 64,
  /** Client: speed of a flame particle (m/s); it lives rangeM / speed seconds. */
  particleSpeedMps: 16,
} as const;
