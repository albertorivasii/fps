// Lobby, match, and spawn tuning (docs 06 and 10). The runtime source of truth.
// If you change a number here, update the doc in the same commit.

export const MAX_PLAYERS = 6; // D12
export const MIN_PLAYERS_TO_START = 2;

/** Maps selectable in the lobby (D25). Only ids present in the `maps` registry are actually playable. */
export const MATCH_MAP_IDS = ['desert-outpost', 'downtown-crossroads', 'drydock'] as const;
export const DEFAULT_MAP_ID = 'desert-outpost';

/** Host-adjustable settings: default and range (doc 06, D11). */
export const SETTINGS = {
  scoreLimit: { default: 20, min: 5, max: 50, step: 5 },
  /** Seconds. 3-20 min, step 1 min. */
  timeLimitSec: { default: 600, min: 180, max: 1200, step: 60 },
} as const;

export const PHASES = {
  /** Movement frozen during the countdown, then everyone spawns at once. */
  countdownSec: 3,
  resultsSec: 20,
} as const;

export const RESPAWN = {
  delaySec: 2, // D15
  /** A player joining during a match spawns within this long. */
  joinInProgressSpawnSec: 2,
} as const;

/** Spawn protection: 1 s or until the player fires, whichever comes first (Q8 default). */
export const SPAWN_PROTECTION = {
  durationSec: 1,
  endsOnFire: true,
} as const;

export const SCORING = {
  pointsPerKill: 1,
  meleeKillsCount: true,
} as const;

/** Nickname rules (doc 04 `Join`). */
export const NICKNAME = {
  minLength: 1,
  maxLength: 16,
  pattern: /^[A-Za-z0-9 _-]{1,16}$/,
} as const;

/** Spawn selection (doc 10). */
export const SPAWNS = {
  minPerMap: 12,
  maxPerMap: 16,
  /** Pick randomly among the best N spawns by distance to the nearest living enemy. */
  pickAmongBest: 3,
  /** Never spawn within this distance of an enemy if any other spawn is possible. */
  minEnemyDistanceM: 10,
  rejectInEnemyLineOfSight: true,
} as const;

/** Results screen (doc 06). K/D = kills / max(deaths, 1), shown to 2 decimals. */
export const RESULTS = {
  kdDecimals: 2,
} as const;

/** Live scoreboard (D87): sent this often during 'playing', plus on every kill. */
export const SCOREBOARD = {
  intervalSec: 1,
  /** How often the server pings each socket (WebSocket control frame) to measure RTT. */
  pingIntervalSec: 1,
} as const;

/** Q9 default: the host can kick players from the lobby. */
export const HOST_CAN_KICK = true;
