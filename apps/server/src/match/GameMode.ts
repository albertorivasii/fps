// Game mode interface (doc 14). FFA is the only v1 implementation; PvE waves (v2) will be another.
// Modes talk about *entities* (PlayerState), not connections, so v2 AI entities can reuse them.
import type {
  KillWeapon,
  MapData,
  MapSpawn,
  MatchSettings,
  PlayerId,
  PlayerMatchStats,
  PlayerState,
} from '@game/shared';

/** Read-only view of the room that a mode may inspect each call. */
export interface GameModeContext {
  tick: number;
  map: MapData;
  settings: MatchSettings;
  /** Every entity in the match, alive or dead. */
  entities: ReadonlyMap<PlayerId, PlayerState>;
  /** Server-side randomness (not the seeded shot RNG). Injected so modes are testable. */
  random: () => number;
  /** Line of sight between two world points, against static map geometry. Provided by the room. */
  hasLineOfSight: (from: [number, number, number], to: [number, number, number]) => boolean;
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
}

export interface GameMode {
  readonly id: string;
  /** Called once when the countdown finishes and the match begins. */
  onMatchStart(ctx: GameModeContext): void;
  /** An entity joined (lobby or in progress). */
  onPlayerJoin(ctx: GameModeContext, id: PlayerId): void;
  /** An entity left. Its stats are kept with `left: true`. */
  onPlayerLeave(ctx: GameModeContext, id: PlayerId): void;
  /** Called after a kill has been applied. */
  onKill(ctx: GameModeContext, kill: KillInfo): void;
  /** Called after damage has been applied (for damage-dealt stats). */
  onDamage(ctx: GameModeContext, attackerId: PlayerId, victimId: PlayerId, dealt: number): void;
  /** Called every server tick while playing. */
  onTick(ctx: GameModeContext): void;
  /** Returns a result when the match should end now, else null. */
  checkEnd(ctx: GameModeContext): MatchEndResult | null;
  /** Picks a spawn for `id` (doc 10: distance + line of sight, random among the best 3). */
  selectSpawn(ctx: GameModeContext, id: PlayerId): MapSpawn;
  /** Ticks until a dead entity respawns. */
  respawnDelayTicks(ctx: GameModeContext, id: PlayerId): number;
  /** Per-player results for MatchEnd. */
  getStats(ctx: GameModeContext): PlayerMatchStats[];
}
