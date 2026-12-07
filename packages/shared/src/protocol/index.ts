import { decodeClientBinary, decodeServerBinary } from './binary';
import { decodeClientJson, decodeServerJson } from './json';
import type { ClientMessage, ServerMessage } from './types';

export * from './types';
export * from './buttons';
export * from './binary';
export * from './json';
export * from './chat';

type Frame = string | ArrayBuffer | ArrayBufferView;

/** Server side: decode any frame from a client (text = JSON, binary = Input/Ping). Throws ProtocolError. */
export function decodeClientMessage(data: Frame): ClientMessage {
  return typeof data === 'string' ? decodeClientJson(data) : decodeClientBinary(data);
}

/** Client side: decode any frame from the server (text = JSON, binary = Snapshot/Pong). Throws ProtocolError. */
export function decodeServerMessage(data: Frame): ServerMessage {
  return typeof data === 'string' ? decodeServerJson(data) : decodeServerBinary(data);
}
