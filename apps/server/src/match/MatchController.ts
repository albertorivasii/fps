// Match flow (doc 06): lobby -> countdown (3 s) -> playing -> results (20 s) -> lobby.
// Owns host-only actions, class selection rules, spawning/respawning, scoring via the GameMode,
// and MatchEnd. The Room forwards lobby messages and calls tick() once per server tick.
//
// Track D's combat applies damage, broadcasts the 'kill' event, and then calls recordKill.
// Combat's own counters (damage, shots, headshots) reach the results via RoomOptions.combat.
import {
  PHASES,
  isPlayerColor,
  isSecondaryId,
  RESPAWN,
  SCOREBOARD,
  SPAWN_PROTECTION,
  TDM,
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
  SecondaryId,
  TeamId,
} from '@game/shared';
import type { Room } from '../room/room';
import type { RoomPlayer } from '../room/registry';
import { worldLineOfSight } from '../spawn';
import { FfaMode } from './FfaMode';
import { TdmMode } from './TdmMode';
import type { CombatCounters, GameMode, GameModeContext, MatchEndResult } from './GameMode';
import { validateSettings } from './settings';

const DEG = Math.PI / 180;

/** A fresh mode for a mode setting (absent = FFA). */
export function createMode(id: MatchSettings['mode']): GameMode {
  return id === 'tdm' ? new TdmMode() : new FfaMode();
}

/** True if moving one player from `from` to `to` keeps the teams within TDM.maxImbalance. */
export function canSwitchTeam(counts: Record<TeamId, number>, from: TeamId, to: TeamId): boolean {
  if (from === to) return true;
  const after = { ...counts, [from]: counts[from] - 1, [to]: counts[to] + 1 };
  return Math.abs(after.red - after.blue) <= TDM.maxImbalance;
}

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
  /** The mode in play (or of the next match). Follows the `mode` setting unless fixed in the constructor. */
  mode: GameMode;

  constructor(
    private readonly room: Room,
    /** Tests can pin a mode; otherwise each match creates one from `settings.mode`. */
    private readonly fixedMode?: GameMode,
    private readonly random: () => number = Math.random,
  ) {
    this.mode = fixedMode ?? createMode(room.settings.mode);
  }

  /** Teams are in play (Team Deathmatch): friendly fire off, team spawns and scores. */
  get teamsActive(): boolean {
    return this.mode.id === 'tdm';
  }

  /**
   * True if `attackerId` must not hurt `victimId`: two different players on the same team in a
   * team mode with friendly fire off. Self-damage is never friendly fire.
   */
  isFriendly(attackerId: PlayerId, victimId: PlayerId): boolean {
    if (!this.teamsActive || TDM.friendlyFire || attackerId === victimId) return false;
    const a = this.room.players.get(attackerId);
    const v = this.room.players.get(victimId);
    return !!a && !!v && a.team === v.team;
  }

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
      ...(this.teamsActive ? { teamOf: (id: PlayerId) => this.room.players.get(id)?.team } : {}),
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
   * v15 (s17): the secondary (pistol or revolver) for the next spawn, independent of the class.
   * Accepted in any phase, alive or not: it only changes `PlayerState.secondary`, which `spawnPlayer`
   * reads at the next spawn; the gun in hand this life (`weapon.secondary`) never changes.
   */
  selectSecondary(p: RoomPlayer, secondary: SecondaryId): boolean {
    if (!isSecondaryId(secondary)) return false;
    if (p.state.secondary !== secondary) {
      p.state.secondary = secondary;
      this.room.broadcastLobby();
    }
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

  /**
   * v14 (Team Deathmatch): move to `team` if that leaves the teams within TDM.maxImbalance. Same
   * phases as a class or color change; refused outside TDM. A refusal re-sends the lobby to the sender.
   */
  selectTeam(p: RoomPlayer, team: TeamId): boolean {
    const ok =
      this.room.settings.mode === 'tdm' &&
      !(this.phase === 'playing' && p.state.alive) &&
      canSwitchTeam(this.room.players.teamCounts(), p.team, team);
    if (!ok) {
      this.room.send(p, { t: 'lobbyState', ...this.room.lobbyState() });
      return false;
    }
    if (p.team !== team) {
      p.team = team;
      this.room.broadcastLobby();
    }
    return true;
  }

  /**
   * Moves the most recent joiners from the bigger team to the smaller one until the sizes differ by
   * at most TDM.maxImbalance. Returns true if anyone moved. (At match start and when the host picks TDM.)
   */
  rebalanceTeams(): boolean {
    let moved = false;
    const counts = this.room.players.teamCounts();
    const newestFirst = this.room.players.byJoinOrder().reverse();
    while (Math.abs(counts.red - counts.blue) > TDM.maxImbalance) {
      const from: TeamId = counts.red > counts.blue ? 'red' : 'blue';
      const to: TeamId = from === 'red' ? 'blue' : 'red';
      const p = newestFirst.find((q) => q.team === from)!;
      p.team = to;
      counts[from]--;
      counts[to]++;
      moved = true;
    }
    return moved;
  }

  /** Host only, lobby only, values in range. An invalid request re-sends the lobby to the host. */
  updateSettings(p: RoomPlayer, requested: MatchSettings): boolean {
    const clean = this.isHost(p) && this.phase === 'lobby' ? validateSettings(requested) : null;
    if (!clean) {
      this.room.send(p, { t: 'lobbyState', ...this.room.lobbyState() });
      return false;
    }
    this.room.settings = clean;
    if (!this.fixedMode && clean.mode !== this.mode.id) this.mode = createMode(clean.mode);
    if (clean.mode === 'tdm') this.rebalanceTeams();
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

  /** Called by the room after Welcome (the room already put them on the smaller team). */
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
        ...(this.teamsActive ? { team: this.room.players.get(s.id)!.team } : {}),
      }));
    const teams = this.teamsActive ? this.mode.teamScores?.(this.ctx()) : undefined;
    return { t: 'scoreboard', scores, ...(teams ? { teams } : {}) };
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
    // A fresh mode per match, from the setting (FFA or TDM), unless a test pinned one.
    if (!this.fixedMode) this.mode = createMode(this.room.settings.mode);
    if (this.teamsActive) this.rebalanceTeams();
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
    this.room.broadcast({
      t: 'matchEnd',
      winnerIds: result.winnerIds,
      stats,
      ...(result.teams ? { teams: result.teams, winnerTeam: result.winnerTeam ?? null } : {}),
    });
    this.room.broadcastLobby();
  }

  private toLobby(): void {
    this.phase = 'lobby';
    this.room.broadcastLobby();
  }
}
