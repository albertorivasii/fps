// Connection + join flow: owns the socket, the clock sync, and the snapshot buffer, sends inputs and
// pings, and hands everything else to listeners (the online game loop and track F's UI).
import { INPUTS_PER_PACKET, PING_INTERVAL_MS, PROTOCOL_VERSION } from '@game/shared';
import type {
  ClassId,
  ClientJsonMessage,
  InputCmd,
  PlayerId,
  ServerJsonMessage,
  ServerMessage,
  Snapshot,
} from '@game/shared';
import { ClockSync } from './clock';
import { InterpDelay } from './interpDelay';
import { NO_LAG } from './lagSim';
import type { LagConfig } from './lagSim';
import { GameSocket, closeReason, defaultSocketUrl } from './socket';
import type { SocketLike } from './socket';
import { SnapshotBuffer } from './snapshotBuffer';

export type NetPhase = 'connecting' | 'joining' | 'joined' | 'closed';

export interface NetListener {
  /** Every JSON message from the server, unchanged (welcome, lobbyState, events, matchEnd, ...). */
  json?(msg: ServerJsonMessage): void;
  /** Each snapshot after it was buffered, with the local receive time. */
  snapshot?(snap: Snapshot, receivedAt: number): void;
  /** Socket closed, with a readable reason. */
  closed?(reason: string, code: number): void;
}

export interface NetClientOptions {
  url?: string;
  lag?: LagConfig;
  /** For tests. */
  createSocket?: (url: string) => SocketLike;
}

/** Pings sent right after joining (100 ms apart) for a fast first clock estimate. */
const PING_BURST = 4;

export class NetClient {
  phase: NetPhase = 'connecting';
  playerId: PlayerId | null = null;
  readonly clock = new ClockSync();
  readonly snapshots = new SnapshotBuffer();
  /** How far behind server time remote players are drawn (adapts to snapshot lateness, N-1). */
  readonly interpDelay = new InterpDelay();
  /** Last few inputs sent; each packet repeats the previous 2 to cover loss (doc 03). */
  private recentInputs: InputCmd[] = [];
  private readonly listeners = new Set<NetListener>();
  private readonly socket: GameSocket;
  private pingTimers: number[] = [];
  private pingInterval: number | undefined;

  constructor(
    private readonly nickname: string,
    private readonly inviteCode: string,
    opts: NetClientOptions = {},
  ) {
    this.socket = new GameSocket(
      opts.url ?? defaultSocketUrl(),
      {
        open: () => {
          this.phase = 'joining';
          this.socket.sendJson({
            t: 'join',
            protocolVersion: PROTOCOL_VERSION,
            nickname: this.nickname,
            inviteCode: this.inviteCode,
          });
        },
        message: (m, at) => this.onMessage(m, at),
        close: (code, reason) => this.onClose(code, reason),
      },
      opts.lag ?? NO_LAG,
      opts.createSocket,
    );
  }

  listen(l: NetListener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** The (fractional) server tick remote players are drawn at now. */
  renderTick(now: number): number {
    return this.interpDelay.renderTick(this.clock, now);
  }

  /** RTT in ms once known. */
  get pingMs(): number | null {
    return this.clock.synced && this.clock.rtt > 0 ? this.clock.rtt : null;
  }

  sendInput(cmd: InputCmd): void {
    if (this.phase !== 'joined') return;
    this.recentInputs.push(cmd);
    if (this.recentInputs.length > INPUTS_PER_PACKET) this.recentInputs.shift();
    this.socket.sendInputs(this.recentInputs);
  }

  send(msg: ClientJsonMessage): void {
    if (this.phase === 'joined') this.socket.sendJson(msg);
  }

  selectClass(cls: ClassId): void {
    this.send({ t: 'selectClass', cls });
  }

  leave(): void {
    this.socket.close(1000, 'leave');
  }

  private onMessage(msg: ServerMessage, at: number): void {
    switch (msg.t) {
      case 'snapshot': {
        this.clock.onSnapshot(msg.tick, at);
        this.interpDelay.onSnapshot(msg.tick, at, this.clock);
        const { t: _t, ...snap } = msg;
        if (this.snapshots.push(snap)) for (const l of this.listeners) l.snapshot?.(snap, at);
        return;
      }
      case 'pong':
        this.clock.onPong(msg.clientTime, msg.serverTick, at);
        return;
      case 'welcome':
        this.phase = 'joined';
        this.playerId = msg.playerId;
        this.clock.initFromWelcome(msg.serverTick, at);
        this.startPings();
        break;
    }
    for (const l of this.listeners) l.json?.(msg);
  }

  private startPings(): void {
    const ping = () => {
      if (this.socket.isOpen) this.socket.sendPing(performance.now());
    };
    for (let i = 0; i < PING_BURST; i++) this.pingTimers.push(window.setTimeout(ping, i * 100));
    this.pingInterval = window.setInterval(ping, PING_INTERVAL_MS);
  }

  private onClose(code: number, reason: string): void {
    this.phase = 'closed';
    for (const t of this.pingTimers) window.clearTimeout(t);
    window.clearInterval(this.pingInterval);
    const text = closeReason(code, reason);
    for (const l of this.listeners) l.closed?.(text, code);
  }
}
