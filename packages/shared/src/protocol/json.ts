// JSON codec for the rare messages (lobby, events, results). Sent as text frames with a string `t`.
import { VOICE } from '../config/voice';
import { CLASS_IDS } from '../config/weapons';
import type { ClassId } from '../config/weapons';
import { ProtocolError } from './binary';
import { SERVER_JSON_TYPES } from './types';
import type { ClientJsonMessage, ServerJsonMessage, VoiceSignalData } from './types';

/** Max accepted text frame from a client, in characters, for every type except `voiceSignal`. */
export const MAX_CLIENT_JSON_CHARS = 1024;
/** Max accepted `voiceSignal` frame (v7). Anything bigger is rejected unparsed. */
export const MAX_CLIENT_VOICE_JSON_CHARS = VOICE.maxSignalChars;

export function encodeJson(msg: ClientJsonMessage | ServerJsonMessage): string {
  return JSON.stringify(msg);
}

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isClass = (v: unknown): v is ClassId =>
  typeof v === 'string' && (CLASS_IDS as readonly string[]).includes(v);
const isFiniteNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isIntIn = (v: unknown, min: number, max: number): v is number =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const isStrMax = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

/** Shape-checks the opaque voice payload and copies only its known fields. */
function decodeVoiceData(d: unknown): VoiceSignalData {
  if (!isObj(d)) throw new ProtocolError('bad voiceSignal');
  switch (d.kind) {
    case 'hello':
    case 'bye':
      return { kind: d.kind };
    case 'offer':
    case 'answer':
      if (!isIntIn(d.sid, 0, 0xffffffff) || !isStrMax(d.sdp, VOICE.maxSdpChars))
        throw new ProtocolError('bad voiceSignal');
      return { kind: d.kind, sid: d.sid, sdp: d.sdp };
    case 'ice':
      if (
        !isIntIn(d.sid, 0, 0xffffffff) ||
        !isStrMax(d.candidate, VOICE.maxCandidateChars) ||
        !(d.sdpMid === null || isStrMax(d.sdpMid, 64)) ||
        !(d.sdpMLineIndex === null || isIntIn(d.sdpMLineIndex, 0, 255))
      ) {
        throw new ProtocolError('bad voiceSignal');
      }
      return {
        kind: 'ice',
        sid: d.sid,
        candidate: d.candidate,
        sdpMid: d.sdpMid,
        sdpMLineIndex: d.sdpMLineIndex,
      };
    default:
      throw new ProtocolError('bad voiceSignal');
  }
}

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
  const o = parseObj(text, MAX_CLIENT_VOICE_JSON_CHARS);
  if (o.t !== 'voiceSignal' && text.length > MAX_CLIENT_JSON_CHARS)
    throw new ProtocolError('message too large');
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
    case 'selectColor':
      // Shape only (a u8). Whether the index is in the palette and free is the server's call.
      if (!Number.isInteger(o.color) || (o.color as number) < 0 || (o.color as number) > 255) {
        throw new ProtocolError('bad selectColor');
      }
      return { t: 'selectColor', color: o.color as number };
    case 'updateSettings':
      if (typeof o.map !== 'string' || !isFiniteNum(o.scoreLimit) || !isFiniteNum(o.timeLimitSec)) {
        throw new ProtocolError('bad updateSettings');
      }
      return {
        t: 'updateSettings',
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
    case 'voiceSignal':
      if (!isIntIn(o.to, 0, 255)) throw new ProtocolError('bad voiceSignal');
      return { t: 'voiceSignal', to: o.to, data: decodeVoiceData(o.data) };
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
