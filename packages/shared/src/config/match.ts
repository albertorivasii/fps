// Lobby, match, and spawn tuning (docs 06 and 10). The runtime source of truth.
// If you change a number here, update the doc in the same commit.

export const MAX_PLAYERS = 6; // D12
export const MIN_PLAYERS_TO_START = 2;

/** Maps selectable in the lobby (D25). Only ids present in the `maps` registry are actually playable. */
export const MATCH_MAP_IDS = ['desert-outpost', 'downtown-crossroads', 'drydock'] as const;
export const DEFAULT_MAP_ID = 'desert-outpost';

/** Game modes the host can pick (doc 06). `ffa` = free-for-all (D10), `tdm` = Team Deathmatch (s16). */
export const GAME_MODE_IDS = ['ffa', 'tdm'] as const;
export type GameModeId = (typeof GAME_MODE_IDS)[number];
export const DEFAULT_GAME_MODE: GameModeId = 'ffa';
export const isGameModeId = (v: unknown): v is GameModeId =>
  typeof v === 'string' && (GAME_MODE_IDS as readonly string[]).includes(v);

/** Host-adjustable settings: default and range (doc 06, D11). */
export const SETTINGS = {
  /** FFA: a player's kills. */
  scoreLimit: { default: 20, min: 5, max: 50, step: 5 },
  /** Team Deathmatch: a team's kills (s16). Applies instead of `scoreLimit` when the mode is `tdm`. */
  teamScoreLimit: { default: 40, min: 10, max: 100, step: 10 },
  /** Seconds. 3-20 min, step 1 min. */
  timeLimitSec: { default: 600, min: 180, max: 1200, step: 60 },
} as const;

/** Score-limit range for a mode (FFA: personal kills; TDM: team kills). */
export const scoreLimitRange = (mode: GameModeId | undefined) =>
  mode === 'tdm' ? SETTINGS.teamScoreLimit : SETTINGS.scoreLimit;

/** Team Deathmatch teams (s16), in display order. Ties when auto-assigning go to the first (Red). */
export const TEAM_IDS = ['red', 'blue'] as const;
export type TeamId = (typeof TEAM_IDS)[number];
export const isTeamId = (v: unknown): v is TeamId =>
  typeof v === 'string' && (TEAM_IDS as readonly string[]).includes(v);

/** Team Deathmatch rules and tuning (doc 06). */
export const TDM = {
  /** Team sizes may differ by at most this much: switches that break it are refused; match start rebalances. */
  maxImbalance: 1,
  /** A suicide or self-kill takes this many points off the player's team. */
  suicidePenalty: 1,
  /** Friendly fire (bullets, melee, flame, knives, grenade and rocket splash). Self-damage still applies. */
  friendlyFire: false,
  /** Team marker / UI colors (armband, helmet stripe, scoreboard, match bar). */
  colors: { red: '#e5484d', blue: '#3e8ef7' } as Record<TeamId, string>,
  names: { red: 'Red', blue: 'Blue' } as Record<TeamId, string>,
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
  /**
   * Team Deathmatch: enemy distance counts only up to this far (m); past it, spawns are ranked by
   * closeness to the nearest living teammate instead.
   */
  teamEnemySafeM: 30,
  /** TDM: score = min(nearest enemy, teamEnemySafeM) - teammateWeight x nearest teammate (m). */
  teammateWeight: 0.5,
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
