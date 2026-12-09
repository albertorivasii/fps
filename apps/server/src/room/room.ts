// The single game room (doc 02 rule 5): player registry, the 60 Hz tick, and 30 Hz snapshots.
// Lobby/match rules (phases, settings, Start Match, spawning, scoring) live in match/
// (MatchController + GameMode). Hit resolution and drops belong to track D: they plug in through
// RoomHooks and report kills/damage/shots to `room.match`.
import {
  DEFAULT_CLASS,
  DEFAULT_GAME_MODE,
  DISCONNECT_TIMEOUT_MS,
  MAX_INPUTS_PER_TICK,
  MAX_SNAPSHOT_SHOTS,
  TICK_MS,
  TICK_RATE,
  clonePlayerState,
  createPhysicsWorld,
  createPlayerState,
  encodeJson,
  encodeSnapshot,
  getMap,
  stepPlayer,
} from '@game/shared';
import type {
  ClientJsonMessage,
  GameEvent,
  InputCmd,
  LobbyStateData,
  MapData,
  MatchPhase,
  MatchSettings,
  PhysicsWorld,
  PlayerId,
  ServerJsonMessage,
  ShotFired,
  SnapshotDrop,
  SnapshotProjectile,
  SnapshotShot,
  WeaponStepResult,
} from '@game/shared';
import { MatchController } from '../match/MatchController';
import type { GameMode } from '../match/GameMode';
import type { MatchCombatPort } from '../match/MatchController';
import type { Logger } from '../net/log';
import { silentLogger } from '../net/log';
import { FixedStepLoop } from './loop';
import type { LoopTimers } from './loop';
import { InputQueue } from './inputQueue';
import { PlayerRegistry } from './registry';
import type { PlayerConn, RoomPlayer } from './registry';
import { buildSnapshot, toSnapshotShot } from './snapshot';
import { ChatLimiter, prepareChat } from './chat';

/** Above this many unsent bytes a client misses snapshots (the next one supersedes them). */
export const SNAPSHOT_SKIP_BUFFERED_BYTES = 64 * 1024;
/** Above this the client is considered stalled and is disconnected. */
export const MAX_BUFFERED_BYTES = 1024 * 1024;
/** Close code for server-initiated kicks (4000-4999 are application codes). */
export const CLOSE_TIMEOUT = 4000;
export const CLOSE_STALLED = 4001;
export const CLOSE_KICKED = 4006;
export const CLOSE_SHUTDOWN = 1001;

/** Extension points for other server tracks. All optional. */
export interface RoomHooks {
  /** After a player's input was simulated (track D: resolve shots / melee). */
  onWeaponStep?(
    room: Room,
    player: RoomPlayer,
    result: WeaponStepResult,
    input: InputCmd,
    tick: number,
  ): void;
  /** Once per tick after inputs and match flow (track D: regen, drop despawns). */
  afterTick?(room: Room, tick: number): void;
  /** Drops to include in snapshots (track D). */
  drops?(room: Room): SnapshotDrop[];
  /** Map weapon pickups lying on their pad at `tick`, as the snapshot bitmask (bit i = pickup i). */
  pickups?(room: Room, tick: number): number;
  /**
   * v11: thrown projectiles to include in snapshots. Called once per snapshot broadcast (the
   * provider may drop entries it has now announced as ended).
   */
  projectiles?(room: Room, tick: number): SnapshotProjectile[];
}

export interface RoomOptions {
  maxPlayers: number;
  minPlayersToStart: number;
  settings: MatchSettings;
  snapshotRate: number;
  log?: Logger;
  /** Wall clock ms, for the disconnect timeout. */
  now?: () => number;
  timers?: LoopTimers;
  hooks?: RoomHooks;
  /** Defaults to FFA. */
  mode?: GameMode;
  /** Dev only (DEV_AUTOSTART): start a match as soon as the lobby has enough players. */
  autoStart?: boolean;
  /** Track D's Combat: stats for the results, and match-lifecycle resets. */
  combat?: MatchCombatPort;
  /** Server randomness for the mode (spawn picks). Defaults to Math.random. */
  random?: () => number;
}

export class Room {
  readonly players = new PlayerRegistry();
  readonly loop: FixedStepLoop;
  readonly log: Logger;
  readonly match: MatchController;
  hostId: PlayerId | null = null;
  settings: MatchSettings;
  map: MapData;
  world: PhysicsWorld;
  /** Tick currently being simulated (or last simulated). */
  tick = 0;
  private readonly now: () => number;
  private readonly snapshotEvery: number;
  /** Shots since the last snapshot broadcast (v5 remote tracers). */
  private pendingShots: SnapshotShot[] = [];
  /** v8 text chat rate limit (no history is kept). */
  private readonly chat = new ChatLimiter();

  constructor(readonly opts: RoomOptions) {
    this.log = opts.log ?? silentLogger;
    this.now = opts.now ?? Date.now;
    this.settings = { ...opts.settings, mode: opts.settings.mode ?? DEFAULT_GAME_MODE };
    this.snapshotEvery = Math.max(1, Math.round(TICK_RATE / opts.snapshotRate));
    this.map = this.loadMap(this.settings.map);
    this.world = createPhysicsWorld(this.map);
    this.match = new MatchController(this, opts.mode, opts.random);
    this.loop = new FixedStepLoop((t) => this.runTick(t), {
      tickMs: TICK_MS,
      timers: opts.timers,
      onSlip: (n) => this.log.warn('tick loop fell behind; skipped ticks', { skipped: n }),
    });
  }

  get phase(): MatchPhase {
    return this.match.phase;
  }

  /** The tick number clients should sync to (Welcome, Pong). */
  get serverTick(): number {
    return this.loop.tick;
  }

  start(): void {
    this.loop.start();
  }

  stop(): void {
    this.loop.stop();
    for (const p of [...this.players.values()])
      this.removePlayer(p.id, CLOSE_SHUTDOWN, 'server shutting down');
  }

  // -------------------------------------------------------------------------------------------
  // Membership
  // -------------------------------------------------------------------------------------------

  get isFull(): boolean {
    return this.players.size >= this.opts.maxPlayers;
  }

  /** Adds an already-validated player (see net/handshake.ts). Returns null if no id is free. */
  addPlayer(conn: PlayerConn, nickname: string): RoomPlayer | null {
    const id = this.players.allocateId();
    if (id === null) return null;
    const player = this.players.add({
      id,
      nickname,
      conn,
      joinedTick: this.serverTick,
      lastSeenMs: this.now(),
      pingMs: null,
      // First free palette color (v7); the player can pick another free one with selectColor.
      color: this.players.freeColor(),
      // v14: the smaller team (ties: Red), in every mode, so a switch to TDM already has teams.
      team: this.players.smallerTeam(),
      inputs: new InputQueue(),
      state: createPlayerState(id, DEFAULT_CLASS),
    });
    if (this.hostId === null) this.hostId = id;
    this.send(player, {
      t: 'welcome',
      playerId: id,
      tickRate: TICK_RATE,
      snapshotRate: TICK_RATE / this.snapshotEvery,
      serverTick: this.serverTick,
      lobby: this.lobbyState(),
    });
    // Join in progress: the joiner gets MatchStart right after Welcome.
    this.match.onPlayerJoined(player);
    this.broadcastEvent({ kind: 'playerJoined', playerId: id, nickname }, id);
    this.broadcastLobby();
    this.log.info('player joined', { id, nickname, players: this.players.size });
    return player;
  }

  /** Removes a player and closes their socket if it's still open. Safe to call twice. */
  removePlayer(id: PlayerId, code = 1000, reason = 'bye'): void {
    const p = this.players.remove(id);
    if (!p) return;
    this.chat.forget(id);
    try {
      p.conn.close(code, reason);
    } catch {
      // Already closed.
    }
    this.log.info('player left', { id, nickname: p.nickname, reason, players: this.players.size });
    this.broadcastEvent({ kind: 'playerLeft', playerId: id, nickname: p.nickname });
    if (this.hostId === id) {
      // Doc 06: the player who has been connected longest becomes host.
      this.hostId = this.players.byJoinOrder()[0]?.id ?? null;
      if (this.hostId !== null) this.broadcastEvent({ kind: 'hostChanged', hostId: this.hostId });
    }
    this.match.onPlayerLeft(p);
    this.broadcastLobby();
  }

  /** Host kick (Q9): tells the player, then closes with CLOSE_KICKED. */
  kickPlayer(id: PlayerId): void {
    const p = this.players.get(id);
    if (!p) return;
    this.send(p, { t: 'kicked' });
    this.removePlayer(id, CLOSE_KICKED, 'kicked by host');
  }

  // -------------------------------------------------------------------------------------------
  // Incoming messages (already decoded and from a joined player)
  // -------------------------------------------------------------------------------------------

  /** Any message counts as a sign of life for the 10 s timeout. */
  touch(id: PlayerId): void {
    const p = this.players.get(id);
    if (p) p.lastSeenMs = this.now();
  }

  /** net/ reports a measured WebSocket round trip (D87). */
  setPing(id: PlayerId, ms: number): void {
    const p = this.players.get(id);
    if (p) p.pingMs = Math.round(ms);
  }

  onInput(id: PlayerId, inputs: readonly InputCmd[]): void {
    this.players.get(id)?.inputs.push(inputs);
  }

  onJson(id: PlayerId, msg: ClientJsonMessage): void {
    const p = this.players.get(id);
    if (!p) return;
    switch (msg.t) {
      case 'selectClass':
        this.match.selectClass(p, msg.cls);
        break;
      case 'selectSecondary':
        this.match.selectSecondary(p, msg.secondary);
        break;
      case 'selectColor':
        this.match.selectColor(p, msg.color);
        break;
      case 'selectTeam':
        this.match.selectTeam(p, msg.team);
        break;
      case 'updateSettings':
        this.match.updateSettings(p, msg);
        break;
      case 'startMatch':
        this.match.startMatch(p);
        break;
      case 'kick':
        this.match.kick(p, msg.playerId);
        break;
      case 'chat': {
        // v8: any phase. Relayed to everyone, sender included; dropped silently if empty or over
        // the rate limit.
        const out = prepareChat(this.chat, p.id, msg.text, this.now());
        if (out) this.broadcast(out);
        break;
      }
      case 'join':
        // A second Join on a live connection is ignored.
        break;
    }
  }

  // -------------------------------------------------------------------------------------------
  // Tick
  // -------------------------------------------------------------------------------------------

  /** One fixed step. Called by the loop; tests call it directly. */
  runTick(tick: number): void {
    this.tick = tick;
    const hooks = this.opts.hooks;

    for (const p of this.players.values()) {
      for (const cmd of p.inputs.take(MAX_INPUTS_PER_TICK)) {
        const s = p.state;
        if (s.alive) {
          // Movement, then weapons, then prevButtons: the same order client prediction uses.
          const result = stepPlayer(s, cmd, this.world, tick);
          hooks?.onWeaponStep?.(this, p, result, cmd, tick);
        } else {
          // Dead or not yet spawned: keep the view angles so the death camera can look around.
          s.yaw = cmd.yaw;
          s.pitch = cmd.pitch;
          s.prevButtons = cmd.buttons;
        }
      }
    }

    this.match.tick(tick);
    hooks?.afterTick?.(this, tick);

    if (tick % this.snapshotEvery === 0) this.broadcastSnapshots(tick);
    if (tick % TICK_RATE === 0) this.checkTimeouts();
  }

  /**
   * Records a fired shot for other players' tracers (v5, D94). `hitDist` = distance to the player
   * it hit, or null. Combat calls this once per resolved shot.
   */
  recordShot(shooterId: PlayerId, shot: ShotFired, hitDist: number | null): void {
    if (this.pendingShots.length < MAX_SNAPSHOT_SHOTS)
      this.pendingShots.push(toSnapshotShot(shooterId, shot, hitDist));
  }

  private broadcastSnapshots(tick: number): void {
    const drops = this.opts.hooks?.drops?.(this) ?? [];
    const pickups = this.opts.hooks?.pickups?.(this, tick) ?? 0;
    const projectiles = this.opts.hooks?.projectiles?.(this, tick) ?? [];
    const shots = this.pendingShots;
    this.pendingShots = [];
    const states = [...this.players.values()].map((p) => p.state);
    for (const p of [...this.players.values()]) {
      const buffered = p.conn.bufferedAmount;
      if (buffered > MAX_BUFFERED_BYTES) {
        this.removePlayer(p.id, CLOSE_STALLED, 'send buffer overflow');
        continue;
      }
      if (buffered > SNAPSHOT_SKIP_BUFFERED_BYTES) continue;
      const snap = buildSnapshot(
        tick,
        p.id,
        p.inputs.lastProcessedSeq,
        states,
        drops,
        shots,
        pickups,
        projectiles,
      );
      p.conn.send(encodeSnapshot(snap));
    }
  }

  private checkTimeouts(): void {
    const now = this.now();
    for (const p of [...this.players.values()]) {
      if (now - p.lastSeenMs > DISCONNECT_TIMEOUT_MS) {
        this.removePlayer(p.id, CLOSE_TIMEOUT, 'timeout');
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  // Outgoing
  // -------------------------------------------------------------------------------------------

  lobbyState(): LobbyStateData {
    const teams = this.settings.mode === 'tdm';
    return {
      phase: this.phase,
      hostId: this.hostId,
      players: this.players.byJoinOrder().map((p) => ({
        id: p.id,
        nickname: p.nickname,
        cls: p.state.cls,
        secondary: p.state.secondary,
        color: p.color,
        ...(teams ? { team: p.team } : {}),
      })),
      settings: { ...this.settings },
    };
  }

  send(p: RoomPlayer, msg: ServerJsonMessage): void {
    p.conn.send(encodeJson(msg));
  }

  broadcast(msg: ServerJsonMessage, exceptId?: PlayerId): void {
    const text = encodeJson(msg);
    for (const p of this.players.values()) if (p.id !== exceptId) p.conn.send(text);
  }

  broadcastEvent(ev: GameEvent, exceptId?: PlayerId): void {
    this.broadcast({ t: 'event', ...ev }, exceptId);
  }

  sendEvent(id: PlayerId, ev: GameEvent): void {
    const p = this.players.get(id);
    if (p) this.send(p, { t: 'event', ...ev });
  }

  broadcastLobby(): void {
    this.broadcast({ t: 'lobbyState', ...this.lobbyState() });
  }

  /** Snapshot of a player's state (for tests and lag-comp history). */
  cloneState(id: PlayerId) {
    const p = this.players.get(id);
    return p ? clonePlayerState(p.state) : undefined;
  }

  /** Switches the map (at match start). Rebuilds the physics world. */
  setMap(id: string): void {
    if (this.map.id === id) return;
    this.map = this.loadMap(id);
    this.world = createPhysicsWorld(this.map);
  }

  private loadMap(id: string): MapData {
    const map = getMap(id);
    if (map) return map;
    // Settings validation only accepts registered maps, so this is for a bad DEFAULT_MAP.
    const fallback = getMap('test-box');
    if (!fallback) throw new Error(`map "${id}" not found and no test-box fallback`);
    this.log.warn('map not registered; using test-box', { requested: id });
    return fallback;
  }
}
