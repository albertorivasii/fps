// Game mode interface (doc 14). FFA and Team Deathmatch (s16) implement it; PvE waves (v2) will be
// another.
// Modes talk about *entities* (PlayerState), not connections, so v2 AI entities can reuse them.
// The MatchController (match/MatchController.ts) owns phases and calls these hooks.
import type {
  KillWeapon,
  MapData,
  MapSpawn,
  MatchSettings,
  PlayerId,
  PlayerMatchStats,
  PlayerState,
  TeamId,
  TeamScores,
} from '@game/shared';

/** Counters kept by combat (track D). Melee is excluded from shots. */
export interface CombatCounters {
  damageDealt: number;
  headshots: number;
  shotsFired: number;
  shotsHit: number;
}

/** Read-only view of the room that a mode may inspect each call. */
export interface GameModeContext {
  tick: number;
  map: MapData;
  settings: MatchSettings;
  /** Every entity in the match right now, alive or dead (players who left are not here). */
  entities: ReadonlyMap<PlayerId, PlayerState>;
  /** Tick the time limit runs out. */
  endsAtTick: number;
  /** The match ends early when fewer than this many players remain (doc 06 end condition 3). */
  minActivePlayers: number;
  /** Damage/shot counters from combat for a player this match (undefined = none recorded). */
  combatStats: (id: PlayerId) => CombatCounters | undefined;
  /** Server-side randomness (not the seeded shot RNG). Injected so modes are testable. */
  random: () => number;
  /** Line of sight between two world points, against static map geometry. Provided by the room. */
  hasLineOfSight: (from: [number, number, number], to: [number, number, number]) => boolean;
  /**
   * Team Deathmatch: a connected player's team (undefined for unknown ids). Absent in modes without
   * teams (FFA), so modes can tell the two apart.
   */
  teamOf?: (id: PlayerId) => TeamId | undefined;
}

export interface KillInfo {
  killerId: PlayerId;
  victimId: PlayerId;
  weapon: KillWeapon;
  headshot: boolean;
  tick: number;
}

export interface MatchEndResult {
  reason: 'score' | 'time' | 'players';
  winnerIds: PlayerId[];
  /** Team modes: final team scores and the winning team (null = draw). */
  teams?: TeamScores;
  winnerTeam?: TeamId | null;
}

export interface GameMode {
  readonly id: string;
  /** Called once when the countdown finishes and the match begins. Resets all stats. */
  onMatchStart(ctx: GameModeContext): void;
  /** An entity entered the match (at match start, or joining in progress). */
  onPlayerJoin(ctx: GameModeContext, id: PlayerId, nickname: string): void;
  /** An entity left. Its stats are kept with `left: true`. */
  onPlayerLeave(ctx: GameModeContext, id: PlayerId): void;
  /** Called after a kill has been applied. */
  onKill(ctx: GameModeContext, kill: KillInfo): void;
  /** Called after damage has been applied. FFA ignores it (combat counts damage); PvE may not. */
  onDamage(ctx: GameModeContext, attackerId: PlayerId, victimId: PlayerId, dealt: number): void;
  /** Called every server tick while playing. */
  onTick(ctx: GameModeContext): void;
  /** Returns a result when the match should end now, else null. */
  checkEnd(ctx: GameModeContext): MatchEndResult | null;
  /** Picks a spawn for `id` (doc 10: distance + line of sight, random among the best 3). */
  selectSpawn(ctx: GameModeContext, id: PlayerId): MapSpawn;
  /** Ticks until a dead entity respawns. */
  respawnDelayTicks(ctx: GameModeContext, id: PlayerId): number;
  /** Per-player results for MatchEnd, sorted for the results screen. */
  getStats(ctx: GameModeContext): PlayerMatchStats[];
  /** Team modes only: live team scores for the Scoreboard message. */
  teamScores?(ctx: GameModeContext): TeamScores;
}
