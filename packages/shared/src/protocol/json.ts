// JSON codec for the rare messages (lobby, events, results). Sent as text frames with a string `t`.
import { CLASS_IDS, isSecondaryId } from '../config/weapons';
import type { ClassId } from '../config/weapons';
import { isGameModeId, isTeamId } from '../config/match';
import { ProtocolError } from './binary';
import { SERVER_JSON_TYPES } from './types';
import type { ClientJsonMessage, ServerJsonMessage } from './types';

/** Max accepted text frame from a client, in characters. Bigger frames are rejected unparsed. */
export const MAX_CLIENT_JSON_CHARS = 1024;

export function encodeJson(msg: ClientJsonMessage | ServerJsonMessage): string {
  return JSON.stringify(msg);
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isClass = (v: unknown): v is ClassId =>
  typeof v === 'string' && (CLASS_IDS as readonly string[]).includes(v);
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function parseObj(text: string, maxChars: number): Obj {
  if (text.length > maxChars) throw new ProtocolError('message too large');
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new ProtocolError('invalid JSON');
  }
  if (!isObj(v) || typeof v.t !== 'string') throw new ProtocolError('missing t');
  return v;
}

/**
 * Server side: parse and shape-check an untrusted text frame from a client.
 * Only checks types and shapes. Game rules (nickname charset, settings ranges, host-only) are the server's job.
 * Returns a fresh object holding only the known fields.
 */
export function decodeClientJson(text: string): ClientJsonMessage {
  const o = parseObj(text, MAX_CLIENT_JSON_CHARS);
  switch (o.t) {
    case 'join':
      if (
        !isFiniteNum(o.protocolVersion) ||
        typeof o.nickname !== 'string' ||
        typeof o.inviteCode !== 'string'
      ) {
        throw new ProtocolError('bad join');
      }
      return {
        t: 'join',
        protocolVersion: o.protocolVersion,
        nickname: o.nickname,
        inviteCode: o.inviteCode,
      };
    case 'selectClass':
      if (!isClass(o.cls)) throw new ProtocolError('bad selectClass');
      return { t: 'selectClass', cls: o.cls };
    case 'selectSecondary':
      if (!isSecondaryId(o.secondary)) throw new ProtocolError('bad selectSecondary');
      return { t: 'selectSecondary', secondary: o.secondary };
    case 'selectColor':
      // Shape only (a u8). Whether the index is in the palette and free is the server's call.
      if (!Number.isInteger(o.color) || (o.color as number) < 0 || (o.color as number) > 255) {
        throw new ProtocolError('bad selectColor');
      }
      return { t: 'selectColor', color: o.color as number };
    case 'selectTeam':
      if (!isTeamId(o.team)) throw new ProtocolError('bad selectTeam');
      return { t: 'selectTeam', team: o.team };
    case 'updateSettings':
      if (
        typeof o.map !== 'string' ||
        !isFiniteNum(o.scoreLimit) ||
        !isFiniteNum(o.timeLimitSec) ||
        (o.mode !== undefined && !isGameModeId(o.mode))
      ) {
        throw new ProtocolError('bad updateSettings');
      }
      return {
        t: 'updateSettings',
        // v14: absent = keep FFA (older shape).
        ...(o.mode !== undefined ? { mode: o.mode } : {}),
        map: o.map,
        scoreLimit: o.scoreLimit,
        timeLimitSec: o.timeLimitSec,
      };
    case 'startMatch':
      return { t: 'startMatch' };
    case 'kick':
      if (
        !Number.isInteger(o.playerId) ||
        (o.playerId as number) < 0 ||
        (o.playerId as number) > 255
      ) {
        throw new ProtocolError('bad kick');
      }
      return { t: 'kick', playerId: o.playerId as number };
    case 'chat':
      // Shape only; the frame cap bounds the length. The server sanitises and cuts it (CHAT).
      if (typeof o.text !== 'string') throw new ProtocolError('bad chat');
      return { t: 'chat', text: o.text };
    default:
      throw new ProtocolError(`unknown client message ${String(o.t)}`);
  }
}

/** Client side: parse a text frame from the (trusted) server. Only the `t` field is checked. */
export function decodeServerJson(text: string): ServerJsonMessage {
  const o = parseObj(text, Number.POSITIVE_INFINITY);
  if (!(SERVER_JSON_TYPES as readonly string[]).includes(o.t as string)) {
    throw new ProtocolError(`unknown server message ${String(o.t)}`);
  }
  return o as unknown as ServerJsonMessage;
}
