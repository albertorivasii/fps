// Every client <-> server message (doc 04). This file is the contract.
// Changing anything here is a cross-track change: bump PROTOCOL_VERSION, update doc 04 and the codec tests.
import type { IceServerConfig } from '../config/voice';
import type { ClassId, DropWeaponId, KillWeapon, WeaponId } from '../config/weapons';
import type { Vec3 } from '../maps/schema';
import type { V3 } from '../math/vec3';

export const PROTOCOL_VERSION = 7; // v2: Kick + Kicked (Q13). v3: own snapshot entry pos/vel are f64. v4: Scoreboard (D87). v5: snapshot shots for remote tracers (D94). v6: Super Shotgun (weapon 4, drop class 3, own special ammo, pickup bits, button 11). v7: player colors (LobbyPlayer.color, SelectColor); voice chat signaling (voiceSignal both ways, Welcome.iceServers)

/** First byte of every binary frame. JSON frames are text and carry a string `t` instead. */
export const BinaryMsgType = {
  Input: 1,
  Ping: 2,
  Snapshot: 3,
  Pong: 4,
} as const;
export type BinaryMsgType = (typeof BinaryMsgType)[keyof typeof BinaryMsgType];

export type PlayerId = number; // u8 on the wire
export type DropId = number; // u16 on the wire

// ---------------------------------------------------------------------------------------------
// Shared payload types
// ---------------------------------------------------------------------------------------------

/**
 * One sampled input. The client produces one per sim tick; the server consumes them in `seq` order.
 * Angles are radians (yaw 0 = facing -z, positive = turn left; positive pitch = look up).
 * `moveX` = strafe (+ right), `moveZ` = forward (+ forward), both in -127..127.
 */
export interface InputCmd {
  seq: number; // u32, increases by 1 per input
  renderTick: number; // u32, server tick the client was showing remote players at (lag comp)
  buttons: number; // u16, see Button
  yaw: number; // f32 radians
  pitch: number; // f32 radians, clamped to +/-89 deg by the server
  moveX: number; // i8
  moveZ: number; // i8
}

export type MatchPhase = 'lobby' | 'countdown' | 'playing' | 'results';

export interface MatchSettings {
  map: string;
  scoreLimit: number;
  timeLimitSec: number;
}

export interface LobbyPlayer {
  id: PlayerId;
  nickname: string;
  cls: ClassId;
  /** v7: index into PLAYER_COLORS. Unique among connected players; the server assigns and changes it. */
  color: number;
}

export interface LobbyStateData {
  phase: MatchPhase;
  hostId: PlayerId | null;
  players: LobbyPlayer[];
  settings: MatchSettings;
}

export interface PlayerMatchStats {
  id: PlayerId;
  nickname: string;
  kills: number;
  deaths: number;
  kd: number;
  damageDealt: number;
  headshots: number;
  shotsFired: number;
  shotsHit: number;
  accuracy: number;
  left: boolean;
}

export type JoinRejectReason = 'bad_code' | 'full' | 'bad_nickname' | 'version' | 'rate_limited';

export type GameEvent =
  | { kind: 'kill'; killerId: PlayerId; victimId: PlayerId; weapon: KillWeapon; headshot: boolean }
  /** Sent to the shooter only. Hit markers appear only on this. */
  | { kind: 'hitConfirm'; targetId: PlayerId; damage: number; headshot: boolean; killed: boolean }
  /** Sent to the victim only. `fromDir` = world yaw (radians) pointing from the victim toward the source. */
  | { kind: 'damaged'; fromDir: number }
  | { kind: 'spawn'; playerId: PlayerId; pos: Vec3; yaw: number }
  | { kind: 'playerJoined'; playerId: PlayerId; nickname: string }
  | { kind: 'playerLeft'; playerId: PlayerId; nickname: string }
  | { kind: 'hostChanged'; hostId: PlayerId };

export type GameEventKind = GameEvent['kind'];

/**
 * v7: WebRTC voice signaling, relayed as-is between two players (the server never reads the SDP).
 * The lower player id always makes the offer, so there is no glare. `sid` names one peer connection
 * attempt (chosen by the offerer, echoed by the answerer); signals with a stale `sid` are dropped.
 * - `hello`: "I just turned voice on, please (re)offer" (sent to lower ids only).
 * - `bye`: "I turned voice off, close our connection".
 */
export type VoiceSignalData =
  | { kind: 'hello' }
  | { kind: 'bye' }
  | { kind: 'offer'; sid: number; sdp: string }
  | { kind: 'answer'; sid: number; sdp: string }
  | {
      kind: 'ice';
      sid: number;
      candidate: string;
      sdpMid: string | null;
      sdpMLineIndex: number | null;
    };

// ---------------------------------------------------------------------------------------------
// Snapshot (binary)
// ---------------------------------------------------------------------------------------------

/** Extra fields only present on the receiving player's own entry. */
export interface OwnPlayerExtras {
  health: number; // u8
  shield: number; // u8
  mag: number; // u8
  reserve: number; // u16
  pistolMag: number; // u8
  pistolReserve: number; // u16
  /**
   * v6: ammo of the special-slot gun (Super Shotgun), present only while the player carries one
   * (u8 mag + u8 reserve on the wire; mag 255 = not carried, decoded as absent).
   */
  special?: { mag: number; reserve: number };
}

export interface SnapshotPlayer {
  id: PlayerId;
  alive: boolean;
  crouching: boolean;
  sprinting: boolean;
  ads: boolean;
  reloading: boolean;
  onLadder: boolean;
  spawnProtected: boolean;
  pos: V3; // f32 x3, feet position
  vel: V3; // f32 x3
  yaw: number; // f32 radians
  pitch: number; // f32 radians
  weapon: WeaponId; // weapon currently held
  cls: ClassId; // selected class
  /** Present only on your own entry. */
  own?: OwnPlayerExtras;
}

export interface SnapshotDrop {
  id: DropId;
  /** The dropped gun: a class primary, or (v6) the Super Shotgun. Index into DROP_WEAPON_IDS. */
  cls: DropWeaponId;
  pos: V3;
}

/**
 * A shot another player fired since the previous snapshot (v5, D94), for remote tracers.
 * The receiver's own shots are never included (they're predicted locally).
 */
export interface SnapshotShot {
  shooterId: PlayerId; // u8
  weapon: WeaponId; // u8
  /** Shot direction after spread/recoil, radians (i16 quantized on the wire). */
  yaw: number;
  pitch: number;
  /** Distance (m) to the player the shot hit, or null if it hit no player (u16 decimeters, 0 = null). */
  hitDist: number | null;
}

export interface Snapshot {
  tick: number;
  lastProcessedSeq: number;
  players: SnapshotPlayer[];
  drops: SnapshotDrop[];
  /** Other players' shots since the last snapshot. Omitted (decodes as absent) when empty. */
  shots?: SnapshotShot[];
  /**
   * v6: which of the map's `weaponPickups` are lying on their pad right now (bit i = pickup i).
   * Omitted (decodes as absent) when none is, so absent = every pickup taken.
   */
  pickups?: number;
}

// ---------------------------------------------------------------------------------------------
// Client -> Server
// ---------------------------------------------------------------------------------------------

export interface JoinMsg {
  t: 'join';
  protocolVersion: number;
  nickname: string;
  inviteCode: string;
}
/** Binary. Holds the newest input plus up to 2 previous ones, oldest first. */
export interface InputMsg {
  t: 'input';
  inputs: InputCmd[];
}
export interface SelectClassMsg {
  t: 'selectClass';
  cls: ClassId;
}
export interface UpdateSettingsMsg extends MatchSettings {
  t: 'updateSettings';
}
export interface StartMatchMsg {
  t: 'startMatch';
}
/**
 * v7: ask for palette color `color` (index into PLAYER_COLORS). Granted only if no other player holds
 * it, in the lobby / countdown / results or while dead; otherwise ignored (the sender gets the
 * unchanged LobbyState back).
 */
export interface SelectColorMsg {
  t: 'selectColor';
  color: number;
}
/** Host only (Q9, Q13). Removes `playerId` from the room. */
export interface KickMsg {
  t: 'kick';
  playerId: PlayerId;
}
/** v7. Voice signaling to one other player; the server relays it as a VoiceRelayMsg. */
export interface VoiceSignalMsg {
  t: 'voiceSignal';
  to: PlayerId;
  data: VoiceSignalData;
}
/** Binary. */
export interface PingMsg {
  t: 'ping';
  clientTime: number; // f64 ms (client clock)
}

export type ClientJsonMessage =
  | JoinMsg
  | SelectClassMsg
  | SelectColorMsg
  | UpdateSettingsMsg
  | StartMatchMsg
  | KickMsg
  | VoiceSignalMsg;
export type ClientBinaryMessage = InputMsg | PingMsg;
export type ClientMessage = ClientJsonMessage | ClientBinaryMessage;

// ---------------------------------------------------------------------------------------------
// Server -> Client
// ---------------------------------------------------------------------------------------------

export interface WelcomeMsg {
  t: 'welcome';
  playerId: PlayerId;
  tickRate: number;
  snapshotRate: number;
  serverTick: number;
  lobby: LobbyStateData;
  /** v7: ICE servers for voice chat (server env ICE_SERVERS). Absent = the client's default STUN. */
  iceServers?: IceServerConfig[];
}
export interface JoinRejectedMsg {
  t: 'joinRejected';
  reason: JoinRejectReason;
}
export interface LobbyStateMsg extends LobbyStateData {
  t: 'lobbyState';
}
export interface MatchStartMsg {
  t: 'matchStart';
  map: string;
  settings: MatchSettings;
  startTick: number;
  endsAtTick: number;
}
/** Binary. */
export interface SnapshotMsg extends Snapshot {
  t: 'snapshot';
}
export type EventMsg = { t: 'event' } & GameEvent;
/** Sent to a player the host kicked, just before the server closes the socket (code 4006). */
export interface KickedMsg {
  t: 'kicked';
}
/** One live scoreboard row (D87). */
export interface ScoreEntry {
  id: PlayerId;
  kills: number;
  deaths: number;
  /** Total damage dealt this match (HP, rounded). */
  damage: number;
  /** Server-measured round trip in ms, or null before the first measurement. */
  pingMs: number | null;
}
/** v4 (D87). About every 1 s during 'playing', plus on every kill. Players still connected only. */
export interface ScoreboardMsg {
  t: 'scoreboard';
  scores: ScoreEntry[];
}
export interface MatchEndMsg {
  t: 'matchEnd';
  winnerIds: PlayerId[];
  stats: PlayerMatchStats[];
}
/** v7. A VoiceSignalMsg from another player. `from` is stamped by the server, never the client. */
export interface VoiceRelayMsg {
  t: 'voiceSignal';
  from: PlayerId;
  data: VoiceSignalData;
}
/** Binary. */
export interface PongMsg {
  t: 'pong';
  clientTime: number; // f64, echoed
  serverTick: number; // u32
}

export type ServerJsonMessage =
  | WelcomeMsg
  | JoinRejectedMsg
  | LobbyStateMsg
  | MatchStartMsg
  | EventMsg
  | MatchEndMsg
  | KickedMsg
  | ScoreboardMsg
  | VoiceRelayMsg;
export type ServerBinaryMessage = SnapshotMsg | PongMsg;
export type ServerMessage = ServerJsonMessage | ServerBinaryMessage;

export const CLIENT_JSON_TYPES = [
  'join',
  'selectClass',
  'selectColor',
  'updateSettings',
  'startMatch',
  'kick',
  'voiceSignal',
] as const;
export const SERVER_JSON_TYPES = [
  'welcome',
  'joinRejected',
  'lobbyState',
  'matchStart',
  'event',
  'matchEnd',
  'kicked',
  'scoreboard',
  'voiceSignal',
] as const;
