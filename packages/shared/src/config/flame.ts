// Flamethrower flame and afterburn (doc 08 "Flamethrower", s15). The runtime source of truth.
// Handling and fuel are in `WEAPONS.flamethrower` (config/weapons.ts). If you change a number here,
// update the doc in the same commit.

export const FLAME = {
  /** Reach of the flame from the shooter's eye (m). */
  rangeM: 8,
  /** Half-angle of the flame cone around the aim (degrees). */
  coneHalfAngleDeg: 12,
  /** Damage per 60 Hz tick to every player in the cone (240/s), before falloff. */
  damagePerTick: 4,
  /** Damage multiplier at `rangeM`; linear from 1 at the muzzle. */
  falloffMinMult: 0.5,
  /** A player touched by the flame burns for this long (refreshed while in the flame, never stacked). */
  afterburnSec: 2,
  /** Afterburn: `afterburnDamage` every `afterburnIntervalSec` (10 per 0.25 s = 80 over 2 s). */
  afterburnIntervalSec: 0.25,
  afterburnDamage: 10,
  /** Flame and afterburn hitConfirm / damaged events are batched per victim over this long. */
  eventBatchSec: 0.1,
  /** Client: flame particles per flamethrower (one pooled draw call each). */
  maxParticles: 64,
  /** Client: speed of a flame particle (m/s); it lives rangeM / speed seconds. */
  particleSpeedMps: 16,
} as const;
