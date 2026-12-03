// WebSocket wrapper: decodes server frames with the shared protocol, encodes client messages, and
// runs both directions through the dev lag simulator when `?lag=` / `?jitter=` are set.
import { WS_PATH, decodeServerMessage, encodeInput, encodeJson, encodePing } from '@game/shared';
import type { ClientJsonMessage, InputCmd, ServerMessage } from '@game/shared';
import { DelayLine, NO_LAG } from './lagSim';
import type { LagConfig } from './lagSim';

/** Human-readable reasons for the server's close codes (D47, D51). */
export function closeReason(code: number, reason: string): string {
  switch (code) {
    case 1000:
      return reason || 'Disconnected';
    case 1001:
      return 'The server is shutting down';
    case 1002:
      return 'Protocol error (try refreshing the page)';
    case 1006:
      return 'Connection lost';
    case 1008:
    case 1009:
      return 'Disconnected by the server (policy)';
    case 4000:
      return 'Timed out';
    case 4001:
      return 'Connection too slow (stalled)';
    case 4003:
      return reason || 'Join rejected';
    case 4004:
      return 'Join timed out';
    case 4005:
      return 'Too many attempts. Wait a minute and try again';
    case 4006:
      return 'You were kicked by the host';
    default:
      return reason ? `${reason} (${code})` : `Disconnected (${code})`;
  }
}

export interface GameSocketEvents {
  open(): void;
  message(msg: ServerMessage, receivedAt: number): void;
  close(code: number, reason: string): void;
}

export interface SocketLike {
  binaryType: BinaryType;
  readonly readyState: number;
  send(data: string | ArrayBufferLike | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
}

export function defaultSocketUrl(loc: Location = location): string {
  return `${loc.protocol === 'https:' ? 'wss' : 'ws'}://${loc.host}${WS_PATH}`;
}

export class GameSocket {
  private readonly ws: SocketLike;
  private readonly up: DelayLine;
  private readonly down: DelayLine;
  private closed = false;

  constructor(
    url: string,
    private readonly on: GameSocketEvents,
    lag: LagConfig = NO_LAG,
    create: (url: string) => SocketLike = (u) => new WebSocket(u) as unknown as SocketLike,
  ) {
    this.up = new DelayLine(lag);
    this.down = new DelayLine(lag);
    this.ws = create(url);
    this.ws.binaryType = 'arraybuffer';
    this.ws.onopen = () => this.on.open();
    this.ws.onmessage = (ev: MessageEvent) => {
      const data = ev.data as string | ArrayBuffer;
      this.down.schedule(performance.now(), () => {
        if (this.closed) return;
        let msg: ServerMessage;
        try {
          msg = decodeServerMessage(data);
        } catch (err) {
          console.warn('[net] bad frame from server', err);
          return;
        }
        this.on.message(msg, performance.now());
      });
    };
    this.ws.onclose = (ev: CloseEvent) => {
      // Let delayed messages land first so a JoinRejected shows before the close.
      this.down.schedule(performance.now(), () => {
        this.closed = true;
        this.on.close(ev.code, ev.reason);
      });
    };
  }

  get isOpen(): boolean {
    return this.ws.readyState === 1 && !this.closed;
  }

  sendJson(msg: ClientJsonMessage): void {
    this.sendRaw(encodeJson(msg));
  }

  /** One Input packet: the newest input plus up to 2 previous ones, oldest first (doc 04). */
  sendInputs(inputs: readonly InputCmd[]): void {
    this.sendRaw(encodeInput(inputs));
  }

  sendPing(clientTime: number): void {
    this.sendRaw(encodePing(clientTime));
  }

  close(code = 1000, reason = 'bye'): void {
    if (this.ws.readyState <= 1) this.ws.close(code, reason);
  }

  private sendRaw(data: string | Uint8Array): void {
    this.up.schedule(performance.now(), () => {
      if (this.ws.readyState === 1) this.ws.send(data as string | ArrayBufferView);
    });
  }
}
