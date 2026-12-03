// The room's player registry: id allocation (u8 on the wire), join order, nickname lookups.
import type { PlayerId, PlayerState } from '@game/shared';
import type { InputQueue } from './inputQueue';

/** What the room needs from a socket. net/ adapts a ws WebSocket to this. */
export interface PlayerConn {
  send(data: string | Uint8Array): void;
  close(code: number, reason: string): void;
  /** Bytes queued but not yet sent (backpressure). */
  readonly bufferedAmount: number;
}

export interface RoomPlayer {
  id: PlayerId;
  nickname: string;
  conn: PlayerConn;
  /** Increases with every join; lowest = connected longest (host transfer, doc 06). */
  joinOrder: number;
  /** Server tick when they joined. */
  joinedTick: number;
  /** Clock ms of the last message received (10 s timeout). */
  lastSeenMs: number;
  /** Last server-measured round trip (ms), null until measured (scoreboard, D87). */
  pingMs: number | null;
  inputs: InputQueue;
  state: PlayerState;
}

/** Ids are 1..255 (0 is never used, so a zeroed buffer can't look like a player). */
const MAX_ID = 255;

export class PlayerRegistry {
  private readonly byId = new Map<PlayerId, RoomPlayer>();
  private joinCounter = 0;
  /** Next id to try. Ids cycle instead of reusing the lowest free one, so a stale client
   *  message about a departed player can't be mistaken for a newcomer right away. */
  private nextId = 1;

  get size(): number {
    return this.byId.size;
  }

  /** Returns a free id, or null if all 255 are in use. */
  allocateId(): PlayerId | null {
    for (let i = 0; i < MAX_ID; i++) {
      const id = this.nextId;
      this.nextId = id >= MAX_ID ? 1 : id + 1;
      if (!this.byId.has(id)) return id;
    }
    return null;
  }

  add(p: Omit<RoomPlayer, 'joinOrder'>): RoomPlayer {
    if (this.byId.has(p.id)) throw new Error(`player id ${p.id} already in use`);
    const player: RoomPlayer = { ...p, joinOrder: this.joinCounter++ };
    this.byId.set(player.id, player);
    return player;
  }

  remove(id: PlayerId): RoomPlayer | undefined {
    const p = this.byId.get(id);
    this.byId.delete(id);
    return p;
  }

  get(id: PlayerId): RoomPlayer | undefined {
    return this.byId.get(id);
  }

  has(id: PlayerId): boolean {
    return this.byId.has(id);
  }

  values(): IterableIterator<RoomPlayer> {
    return this.byId.values();
  }

  /** Oldest connection first. */
  byJoinOrder(): RoomPlayer[] {
    return [...this.byId.values()].sort((a, b) => a.joinOrder - b.joinOrder);
  }

  nicknames(): string[] {
    return [...this.byId.values()].map((p) => p.nickname);
  }
}
