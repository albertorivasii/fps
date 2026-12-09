// Every client <-> server message (doc 04). This file is the contract.
// Changing anything here is a cross-track change: bump PROTOCOL_VERSION, update doc 04 and the codec tests.
import type {
  ClassId,
  DropWeaponId,
  KillWeapon,
  SecondaryId,
  SpecialWeaponId,
  WeaponId,
} from '../config/weapons';
import type { ProjectileKind } from '../config/throwables';
import type { GameModeId, TeamId } from '../config/match';
import type { Vec3 } from '../maps/schema';
import type { V3 } from '../math/vec3';

export const PROTOCOL_VERSION = 15; // v2: Kick + Kicked (Q13). v3: own snapshot entry pos/vel are f64. v4: Scoreboard (D87). v5: snapshot shots for remote tracers (D94). v6: Super Shotgun (weapon 4, drop class 3, own special ammo, pickup bits, button 11). v7: player colors (LobbyPlayer.color, SelectColor); voice chat signaling. v8: voice removed (no voiceSignal, no Welcome.iceServers); text chat (chat both ways). v9: own entry slideTicks + slideCooldownTicks (sliding). v10: pickup bits u16, bits 8..15 = health packs. v11: throwables (buttons 12-13, own grenade/knife counts, snapshot projectile block, kill weapons 'grenade' / 'knife'). v12: weapon 5 = rocket (special slot, was the shotgun), class 3 = shotgun, projectile kind 2 = rocket, drop class 4 = rocket. v13: flamethrower (weapon 6, drop class 5, kill weapon 'flamethrower'), player fx byte (flaming, burning), own special weapon byte. v14: Team Deathmatch (MatchSettings.mode, LobbyPlayer.team, selectTeam, team scores in Scoreboard / MatchEnd, PlayerMatchStats.team). v15: Revolver (weapon 7) + secondary choice (selectSecondary, LobbyPlayer.secondary, own entry u8 secondary); jetpack (fx bit 2 jetting, own jetFuel / jetTicks / jetDelayTicks)
/** v10: `Snapshot.pickups` bit of the map's first health pack (health pack i = bit 8 + i). */
export const HEALTH_PACK_BIT0 = 8;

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
export type ProjectileId = number; // u16 on the wire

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
  /** v14: game mode. Absent = 'ffa' (the server always sends it). */
  mode?: GameModeId;
  map: string;
  /** FFA: a player's kills to win. TDM (v14): a team's kills to win. */
  scoreLimit: number;
  timeLimitSec: number;
}

/** v14: Team Deathmatch team scores (kills by members, minus suicides). */
export interface TeamScores {
  red: number;
  blue: number;
}

export interface LobbyPlayer {
  id: PlayerId;
  nickname: string;
  cls: ClassId;
  /** v7: index into PLAYER_COLORS. Unique among connected players; the server assigns and changes it. */
  color: number;
  /**
   * v15: secondary selected for the next spawn (pistol or revolver). The server always sends it;
   * absent = pistol.
   */
  secondary?: SecondaryId;
  /** v14: the player's team. Present only while the mode setting is 'tdm'. */
  team?: TeamId;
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
  /** v14: Team Deathmatch only, the team they finished on. */
  team?: TeamId;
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
   * v6: ammo of the special-slot gun (v12: Rocket Launcher; Super Shotgun before), present only while the player carries one
   * (u8 mag + u8 reserve on the wire; mag 255 = not carried, decoded as absent).
   */
  special?: { weapon: SpecialWeaponId; mag: number; reserve: number };
  /** v9: ticks of slide left (`PlayerState.slideTicks`, u8; 0 = not sliding). */
  slideTicks: number;
  /** v9: steps until another slide may start (`PlayerState.slideCooldownTicks`, u8). */
  slideCooldownTicks: number;
  /** v11: sticky grenades carried (u8). */
  grenades: number;
  /** v15: the gun in the secondary slot this life (u8 index into SECONDARY_IDS). */
  secondary: SecondaryId;
  /** v11: throwing knives carried (u8). */
  knives: number;
  /** v15: jetpack fuel in ticks of thrust (`PlayerState.jetFuel`, u8; full = `JET_FUEL_TICKS`). */
  jetFuel: number;
  /** v15: ticks left of the current jetpack burst (`PlayerState.jetTicks`, u8; 0 = not thrusting). */
  jetTicks: number;
  /** v15: steps before fuel starts refilling (`PlayerState.jetDelayTicks`, u8). */
  jetDelayTicks: number;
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
  /** v13: burning flamethrower fuel this tick (fx bit 0). Decoded as absent when false. */
  flaming?: boolean;
  /** v13: on fire (afterburn, fx bit 1). Decoded as absent when false. */
  burning?: boolean;
  /** v15: jetpack thrust on (fx bit 2). Decoded as absent when false. */
  jetting?: boolean;
  /** Present only on your own entry. */
  own?: OwnPlayerExtras;
}

export interface SnapshotDrop {
  id: DropId;
  /** The dropped gun: a class primary, or the special gun (v12: Rocket Launcher). Index into DROP_WEAPON_IDS. */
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

/**
 * v11: a live projectile (sticky grenade or throwing knife; v12 also a rocket). Positions are world space; a
 * grenade stuck to a player is sent where it is on them each snapshot.
 */
export interface SnapshotProjectile {
  id: ProjectileId; // u16
  kind: ProjectileKind; // u8, index into PROJECTILE_KINDS (v12: 2 = rocket)
  ownerId: PlayerId; // u8
  pos: V3; // f32 x3
  /** Direction of travel (the last one, once stuck), radians; i16 quantized like shots. */
  yaw: number;
  pitch: number;
  /** Lying stuck in map geometry or on a player (no longer moving on its own). */
  stuck: boolean;
  /** The player it is stuck to, or null (u8 on the wire, 255 = none). */
  stuckTo: PlayerId | null;
  /**
   * Its last snapshot: a grenade that just exploded at `pos`, or a knife that just hit a player.
   * Sent once, then the projectile is gone. A projectile that disappears without it (picked up,
   * timed out, match reset) just vanishes.
   */
  ended: boolean;
}

export interface Snapshot {
  tick: number;
  lastProcessedSeq: number;
  players: SnapshotPlayer[];
  drops: SnapshotDrop[];
  /** Other players' shots since the last snapshot. Omitted (decodes as absent) when empty. */
  shots?: SnapshotShot[];
  /** v11: live thrown projectiles. Omitted (decodes as absent) when there are none. */
  projectiles?: SnapshotProjectile[];
  /**
   * v6: which of the map's `weaponPickups` are lying on their pad right now (bit i = pickup i).
   * v10: u16, and bit 8 + i = the map's `healthPacks[i]` is on its pad (`HEALTH_PACK_BIT0`).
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
/**
 * v15: pick the secondary (pistol or revolver) for the next spawn, independent of the class. Same
 * phases as SelectClass (lobby, countdown, results, dead or not yet spawned); ignored while alive.
 */
export interface SelectSecondaryMsg {
  t: 'selectSecondary';
  secondary: SecondaryId;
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
/**
 * v14 (Team Deathmatch): move to `team`. Same phases as SelectColor; refused (the sender gets the
 * unchanged LobbyState back) outside TDM or if it would leave the teams more than TDM.maxImbalance apart.
 */
export interface SelectTeamMsg {
  t: 'selectTeam';
  team: TeamId;
}
/** Host only (Q9, Q13). Removes `playerId` from the room. */
export interface KickMsg {
  t: 'kick';
  playerId: PlayerId;
}
/**
 * v8: a text chat line. The server sanitises it (sanitizeChatText), rate-limits it (CHAT) and
 * relays it to everyone in the room, sender included, as a ChatRelayMsg. No history is kept.
 */
export interface ChatMsg {
  t: 'chat';
  text: string;
}
/** Binary. */
export interface PingMsg {
  t: 'ping';
  clientTime: number; // f64 ms (client clock)
}

export type ClientJsonMessage =
  | JoinMsg
  | SelectClassMsg
  | SelectSecondaryMsg
  | SelectColorMsg
  | SelectTeamMsg
  | UpdateSettingsMsg
  | StartMatchMsg
  | KickMsg
  | ChatMsg;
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
  /** v14: Team Deathmatch only. */
  team?: TeamId;
}
/** v4 (D87). About every 1 s during 'playing', plus on every kill. Players still connected only. */
export interface ScoreboardMsg {
  t: 'scoreboard';
  scores: ScoreEntry[];
  /** v14: Team Deathmatch only, the live team scores. */
  teams?: TeamScores;
}
export interface MatchEndMsg {
  t: 'matchEnd';
  /** FFA: the winner(s). TDM: the winning team's connected members ([] on a draw). */
  winnerIds: PlayerId[];
  stats: PlayerMatchStats[];
  /** v14: Team Deathmatch only, the final team scores and the winning team (null = draw). */
  teams?: TeamScores;
  winnerTeam?: TeamId | null;
}
/** v8. A chat line from `from` (stamped by the server, never trusted from the client). */
export interface ChatRelayMsg {
  t: 'chat';
  from: PlayerId;
  text: string;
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
  | ChatRelayMsg;
export type ServerBinaryMessage = SnapshotMsg | PongMsg;
export type ServerMessage = ServerJsonMessage | ServerBinaryMessage;

export const CLIENT_JSON_TYPES = [
  'join',
  'selectClass',
  'selectSecondary',
  'selectColor',
  'selectTeam',
  'updateSettings',
  'startMatch',
  'kick',
  'chat',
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
  'chat',
] as const;
