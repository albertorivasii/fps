// Test helpers for room/ and match/ (not imported by the server entry, so not bundled).
import { decodeServerMessage } from '@game/shared';
import type { ServerMessage } from '@game/shared';
import type { PlayerConn } from './registry';

/** Records decoded server messages instead of sending them. */
export class FakeConn implements PlayerConn {
  sent: ServerMessage[] = [];
  closed: { code: number; reason: string } | null = null;
  bufferedAmount = 0;
  send(data: string | Uint8Array) {
    this.sent.push(decodeServerMessage(data));
  }
  close(code: number, reason: string) {
    this.closed = { code, reason };
  }
  of<T extends ServerMessage['t']>(t: T) {
    return this.sent.filter((m): m is Extract<ServerMessage, { t: T }> => m.t === t);
  }
  events<K extends string>(kind: K) {
    return this.of('event').filter((e) => e.kind === kind) as Extract<
      ServerMessage,
      { t: 'event'; kind: K }
    >[];
  }
  clear() {
    this.sent = [];
  }
}
