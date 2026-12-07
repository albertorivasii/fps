// HUD radar tuning (doc 11): a CoD-style minimap where enemies show up only while they fire. The
// runtime source of truth. If you change a number here, update doc 11 in the same commit.

export const RADAR = {
  /** World distance (m) from the player to the radar's rim. Farther pings are pinned to the rim. */
  rangeM: 40,
  /** A firing enemy's dot stays at full strength this long (ms) after their last shot... */
  pingHoldMs: 2000,
  /** ...then fades out over this long (ms). */
  pingFadeMs: 500,
  /** Most pings tracked at once (one per shooter, refreshed by each new shot). */
  maxPings: 16,
} as const;
