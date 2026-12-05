// Match flow (doc 06): lobby -> countdown (3 s) -> playing -> results (20 s) -> lobby.
// Owns host-only actions, class selection rules, spawning/respawning, scoring via the GameMode,
// and MatchEnd. The Room forwards lobby messages and calls tick() once per server tick.
//
// Track D's combat applies damage, broadcasts the 'kill' event, and then calls recordKill.
// Combat's own counters (damage, shots, headshots) reach the results via RoomOptions.combat.
import {
  PHASES,
  isPlayerColor,
  RESPAWN,
  SCOREBOARD,
  SPAWN_PROTECTION,
  secToTicks,
  spawnPlayer,
} from '@game/shared';
import type {
  ClassId,
  KillWeapon,
  MatchPhase,
  MatchSettings,
  PlayerId,
  PlayerState,
  ScoreboardMsg,
} from '@game/shared';
import type { Room } from '../room/room';
import type { RoomPlayer } from '../room/registry';
import { worldLineOfSight } from '../spawn';
import { FfaMode } from './FfaMode';
import type { CombatCounters, GameMode, GameModeContext, MatchEndResult } from './GameMode';
import { validateSettings } from './settings';

const DEG = Math.PI / 180;

export interface KillReport {
  killerId: PlayerId;
  victimId: PlayerId;
  weapon: KillWeapon;
  headshot: boolean;
}

/** What the match needs from track D's Combat (satisfied structurally; no import). */
export interface MatchCombatPort {
  stats(id: PlayerId): CombatCounters | undefined;
  resetStats(): void;
  forget(id: PlayerId): void;
  clearDrops(): void;
}

export class MatchController {
  phase: MatchPhase = 'lobby';
  /** Tick the match proper starts (end of countdown). */
  startTick = 0;
  /** Tick the time limit runs out. */
  endsAtTick = 0;
  /** End of the current countdown or results phase. */
  private phaseEndTick = 0;
  /** Dead (or not yet spawned) players and the tick they spawn. */
  private readonly respawnAt = new Map<PlayerId, number>();
  /** Next periodic Scoreboard broadcast (D87). */
  private nextScoreboardTick = 0;
  lastResult: MatchEndResult | null = null;

  constructor(
    private readonly room: Room,
    readonly mode: GameMode = new FfaMode(),
    private readonly random: () => number = Math.random,
  ) {}

  /** The match ends early below this many players. 2 normally; 1 when solo testing (MIN=1). */
  get minActivePlayers(): number {
    return Math.min(2, this.room.opts.minPlayersToStart);
  }

  get inMatch(): boolean {
    return this.phase === 'countdown' || this.phase === 'playing';
  }

  /** When `id` is due to (re)spawn, or undefined. */
  respawnTick(id: PlayerId): number | undefined {
    return this.respawnAt.get(id);
  }

  ctx(): GameModeContext {
    const entities = new Map<PlayerId, PlayerState>();
    for (const p of this.room.players.values()) entities.set(p.id, p.state);
    return {
      tick: this.room.tick,
      map: this.room.map,
      settings: this.room.settings,
      entities,
      endsAtTick: this.endsAtTick,
      minActivePlayers: this.minActivePlayers,
      combatStats: (id) => this.room.opts.combat?.stats(id),
      random: this.random,
      hasLineOfSight: worldLineOfSight(this.room.world),
    };
  }

  // -------------------------------------------------------------------------------------------
  // Lobby actions
  // -------------------------------------------------------------------------------------------

  /** Doc 04: allowed in the lobby, on the death screen, and before first spawn. Applies next spawn. */
  selectClass(p: RoomPlayer, cls: ClassId): boolean {
    if (this.phase === 'playing' && p.state.alive) return false;
    p.state.cls = cls;
    this.room.broadcastLobby();
    return true;
  }

  /**
   * v7: switch to palette color `color` if it's a palette index nobody else holds. Same phases as a
   * class change (lobby, countdown, results, or dead/not yet spawned). The player's old color is freed
   * by the switch. A refused request re-sends the unchanged lobby to the sender so their picker resyncs.
   */
  selectColor(p: RoomPlayer, color: number): boolean {
    const holder = isPlayerColor(color) ? this.room.players.colorHolder(color) : undefined;
    const ok =
      isPlayerColor(color) &&
      (holder === undefined || holder === p) &&
      !(this.phase === 'playing' && p.state.alive);
    if (!ok) {
      this.room.send(p, { t: 'lobbyState', ...this.room.lobbyState() });
      return false;
    }
    if (p.color !== color) {
      p.color = color;
      this.room.broadcastLobby();
    }
    return true;
  }

  /** Host only, lobby only, values in range. An invalid request re-sends the lobby to the host. */
  updateSettings(p: RoomPlayer, requested: MatchSettings): boolean {
    const clean = this.isHost(p) && this.phase === 'lobby' ? validateSettings(requested) : null;
    if (!clean) {
      this.room.send(p, { t: 'lobbyState', ...this.room.lobbyState() });
      return false;
    }
    this.room.settings = clean;
    this.room.broadcastLobby();
    return true;
  }

  /** Host only, lobby only, at least MIN_PLAYERS_TO_START players. */
  startMatch(p: RoomPlayer): boolean {
    if (!this.isHost(p) || this.phase !== 'lobby') return false;
    if (this.room.players.size < this.room.opts.minPlayersToStart) return false;
    this.beginCountdown();
    return true;
  }

  /** Host only (Q9). The host can't kick themself. */
  kick(p: RoomPlayer, targetId: PlayerId): boolean {
    if (!this.isHost(p) || targetId === p.id || !this.room.players.has(targetId)) return false;
    this.room.kickPlayer(targetId);
    return true;
  }

  private isHost(p: RoomPlayer): boolean {
    return this.room.hostId === p.id;
  }

  // -------------------------------------------------------------------------------------------
  // Membership
  // -------------------------------------------------------------------------------------------

  /** Called by the room after Welcome. */
  onPlayerJoined(p: RoomPlayer): void {
    if (!this.inMatch) return;
    // Join in progress (doc 06): skip the lobby, pick a class, spawn within 2 s.
    this.room.send(p, this.matchStartMsg());
    if (this.phase === 'playing') {
      this.mode.onPlayerJoin(this.ctx(), p.id, p.nickname);
      this.respawnAt.set(p.id, this.room.tick + secToTicks(RESPAWN.joinInProgressSpawnSec));
      this.room.send(p, this.scoreboardMsg()); // live scores right away, not after up to 1 s
    }
    // During the countdown they spawn with everyone at the start.
  }

  /** Called by the room after the player was removed from the registry. */
  onPlayerLeft(p: RoomPlayer): void {
    this.respawnAt.delete(p.id);
    this.room.opts.combat?.forget(p.id);
    if (this.phase === 'playing') {
      // Stats are kept and shown with "(left)". checkEnd handles "fewer than 2 remain" next tick.
      this.mode.onPlayerLeave(this.ctx(), p.id);
    } else if (
      this.phase === 'countdown' &&
      this.room.players.size < this.room.opts.minPlayersToStart
    ) {
      this.room.log.info('countdown cancelled: not enough players');
      this.phase = 'lobby';
      this.room.broadcastLobby();
    }
  }

  // -------------------------------------------------------------------------------------------
  // Combat reports (track D)
  // -------------------------------------------------------------------------------------------

  /**
   * A player died (called by combat after it applied the damage and broadcast the 'kill' event).
   * Marks the victim dead, schedules the respawn, and scores it. The end check runs in the same
   * tick (tick() is called after inputs).
   */
  recordKill(k: KillReport): void {
    if (this.phase !== 'playing') return;
    const victim = this.room.players.get(k.victimId);
    if (victim) {
      victim.state.alive = false;
      const ctx = this.ctx();
      this.respawnAt.set(k.victimId, this.room.tick + this.mode.respawnDelayTicks(ctx, k.victimId));
    }
    this.mode.onKill(this.ctx(), { ...k, tick: this.room.tick });
    this.broadcastScoreboard();
  }

  /** Live scores (D87): connected players only, in ranking order. */
  scoreboardMsg(): ScoreboardMsg {
    const scores = this.mode
      .getStats(this.ctx())
      .filter((s) => !s.left && this.room.players.has(s.id))
      .map((s) => ({
        id: s.id,
        kills: s.kills,
        deaths: s.deaths,
        damage: s.damageDealt,
        pingMs: this.room.players.get(s.id)!.pingMs,
      }));
    return { t: 'scoreboard', scores };
  }

  private broadcastScoreboard(): void {
    this.room.broadcast(this.scoreboardMsg());
    this.nextScoreboardTick = this.room.tick + secToTicks(SCOREBOARD.intervalSec);
  }

  // -------------------------------------------------------------------------------------------
  // Tick
  // -------------------------------------------------------------------------------------------

  tick(tick: number): void {
    switch (this.phase) {
      case 'countdown':
        if (tick >= this.phaseEndTick) this.startPlaying();
        break;
      case 'playing': {
        for (const [id, at] of [...this.respawnAt]) {
          if (tick < at) continue;
          const p = this.room.players.get(id);
          if (p) this.spawn(p);
          else this.respawnAt.delete(id);
        }
        const ctx = this.ctx();
        this.mode.onTick(ctx);
        const end = this.mode.checkEnd(ctx);
        if (end) this.endMatch(end);
        else if (tick >= this.nextScoreboardTick) this.broadcastScoreboard();
        break;
      }
      case 'results':
        if (tick >= this.phaseEndTick) this.toLobby();
        break;
      case 'lobby':
        if (
          this.room.opts.autoStart &&
          this.room.players.size >= this.room.opts.minPlayersToStart
        ) {
          this.room.log.info('DEV_AUTOSTART: starting match');
          this.beginCountdown();
        }
        break;
    }
  }

  // -------------------------------------------------------------------------------------------
  // Transitions
  // -------------------------------------------------------------------------------------------

  private matchStartMsg() {
    return {
      t: 'matchStart' as const,
      map: this.room.settings.map,
      settings: { ...this.room.settings },
      startTick: this.startTick,
      endsAtTick: this.endsAtTick,
    };
  }

  private beginCountdown(): void {
    this.room.setMap(this.room.settings.map);
    const now = this.room.tick;
    this.phase = 'countdown';
    this.phaseEndTick = now + secToTicks(PHASES.countdownSec);
    this.startTick = this.phaseEndTick;
    this.endsAtTick = this.startTick + secToTicks(this.room.settings.timeLimitSec);
    this.lastResult = null;
    this.respawnAt.clear();
    for (const p of this.room.players.values()) p.state.alive = false; // movement frozen
    this.room.log.info('match countdown', {
      map: this.room.map.id,
      players: this.room.players.size,
    });
    this.room.broadcast(this.matchStartMsg());
    this.room.broadcastLobby();
  }

  private startPlaying(): void {
    this.phase = 'playing';
    this.room.opts.combat?.resetStats();
    this.room.opts.combat?.clearDrops();
    this.mode.onMatchStart(this.ctx());
    for (const p of this.room.players.byJoinOrder()) {
      this.mode.onPlayerJoin(this.ctx(), p.id, p.nickname);
      this.spawn(p);
    }
    this.room.broadcastLobby();
    this.broadcastScoreboard();
  }

  /** Brings a player to life at a spawn chosen by the mode (the single spawn seam for track D). */
  spawn(p: RoomPlayer): void {
    const s = this.mode.selectSpawn(this.ctx(), p.id);
    const yaw = s.yaw * DEG; // map JSON yaw is degrees (D35)
    const pos = { x: s.pos[0], y: s.pos[1], z: s.pos[2] };
    spawnPlayer(p.state, pos, yaw, this.room.tick + secToTicks(SPAWN_PROTECTION.durationSec));
    this.respawnAt.delete(p.id);
    this.room.broadcastEvent({ kind: 'spawn', playerId: p.id, pos: [pos.x, pos.y, pos.z], yaw });
  }

  private endMatch(result: MatchEndResult): void {
    const stats = this.mode.getStats(this.ctx());
    this.phase = 'results';
    this.phaseEndTick = this.room.tick + secToTicks(PHASES.resultsSec);
    this.lastResult = result;
    this.respawnAt.clear();
    for (const p of this.room.players.values()) p.state.alive = false;
    this.room.opts.combat?.clearDrops();
    this.room.log.info('match ended', { reason: result.reason, winners: result.winnerIds });
    this.room.broadcast({ t: 'matchEnd', winnerIds: result.winnerIds, stats });
    this.room.broadcastLobby();
  }

  private toLobby(): void {
    this.phase = 'lobby';
    this.room.broadcastLobby();
  }
}
