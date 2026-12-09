// Binary codec for the frequent messages: Input, Ping, Snapshot, Pong (doc 04).
// All multi-byte values are little-endian. Every frame starts with a u8 BinaryMsgType.
//
// Input:    u8 type | u8 count (1..3) | count x InputEntry (oldest first)
//   InputEntry (20 B): u32 seq | u32 renderTick | u16 buttons | f32 yaw | f32 pitch | i8 moveX | i8 moveZ
// Ping:     u8 type | f64 clientTime
// Pong:     u8 type | f64 clientTime | u32 serverTick
// Snapshot: u8 type | u32 tick | u32 lastProcessedSeq | u8 playerCount | u8 dropCount
//           | playerCount x PlayerEntry | dropCount x DropEntry
//   PlayerEntry (36 B, +36 B when flag OWN is set):
//     u8 id | u8 flags | f32x3 pos | f32x3 vel | f32 yaw | f32 pitch | u8 weapon | u8 cls
//     (own entry, v3: f64x3 pos | f64x3 vel instead of the f32s, so prediction re-bases on the exact
//      server state)
//     [own: u8 health | u8 shield | u8 mag | u16 reserve | u8 pistolMag | u16 pistolReserve]
//   DropEntry (15 B): u16 id | u8 cls | f32x3 pos
//   v5: then u8 shotCount | shotCount x ShotEntry (the block is always present, count may be 0)
//   ShotEntry (8 B): u8 shooterId | u8 weapon | i16 yaw (pi = 32767) | i16 pitch (pi/2 = 32767)
//                    | u16 hitDist in decimeters (0 = hit no player)
//   v6: own extras end with u8 specialMag | u8 specialReserve (Super Shotgun; mag 255 = not carried);
//       weapon index 4 = shotgun; drop cls indexes DROP_WEAPON_IDS (3 = shotgun); and the frame ends
//       with u8 pickupBits (bit i = map weaponPickups[i] is on its pad)
//   v9: own extras then end with u8 slideTicks | u8 slideCooldownTicks (sliding)
//   v10: the frame ends with u16 pickupBits instead of u8: bits 0..7 = map weaponPickups[i],
//        bits 8..15 = map healthPacks[i] on their pad (D169)
//   v11: own extras then end with u8 grenades | u8 knives; after the shot block comes
//        u8 projectileCount | projectileCount x ProjectileEntry, then the u16 pickup bits
//   v13: every PlayerEntry gains u8 fx after cls (bit 0 flaming, bit 1 burning); own extras gain
//        u8 specialWeapon (SPECIAL_WEAPON_IDS index) right after specialReserve. Weapon index 6 =
//        flamethrower; drop cls 5 = flamethrower
//   v15: fx bit 2 = jetting (jetpack thrust on); own extras then end with u8 jetFuel | u8 jetTicks
//        | u8 jetDelayTicks (jetpack, s17)
//   v12: no layout change. Weapon index 5 = rocket (special slot); class index 3 = shotgun (a class);
//        projectile kind 2 = rocket; drop cls 4 = rocket
//   v15: own extras then end with u8 secondary (SECONDARY_IDS index: 0 pistol, 1 revolver); weapon
//        index 7 = revolver
//   ProjectileEntry (22 B): u16 id | u8 kind (PROJECTILE_KINDS) | u8 ownerId | u8 flags
//                           (bit 0 stuck, bit 1 ended) | u8 stuckTo (255 = none) | f32x3 pos
//                           | i16 yaw | i16 pitch (same quantization as shots)
import {
  CLASS_IDS,
  DROP_WEAPON_IDS,
  SECONDARY_IDS,
  SPECIAL_WEAPON_IDS,
  WEAPON_IDS,
} from '../config/weapons';
import { PROJECTILE_KINDS } from '../config/throwables';
import type { ProjectileKind } from '../config/throwables';
import type {
  ClassId,
  DropWeaponId,
  SecondaryId,
  SpecialWeaponId,
  WeaponId,
} from '../config/weapons';
import { INPUTS_PER_PACKET } from '../config/net';
import { BinaryMsgType } from './types';
import type {
  ClientBinaryMessage,
  InputCmd,
  ServerBinaryMessage,
  Snapshot,
  SnapshotDrop,
  SnapshotPlayer,
  SnapshotProjectile,
} from './types';

export class ProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProtocolError';
  }
}

/** Snapshot player `flags` bits. Bits 0-6 are from doc 04; bit 7 marks the receiver's own entry. */
export const PlayerFlag = {
  Alive: 1 << 0,
  Crouching: 1 << 1,
  Sprinting: 1 << 2,
  Ads: 1 << 3,
  Reloading: 1 << 4,
  OnLadder: 1 << 5,
  SpawnProtected: 1 << 6,
  Own: 1 << 7,
} as const;

/** v13: snapshot player `fx` byte bits. */
export const PlayerFx = {
  Flaming: 1 << 0,
  Burning: 1 << 1,
  /** v15: jetpack thrust on (s17). */
  Jetting: 1 << 2,
} as const;

export const INPUT_ENTRY_BYTES = 20;
export const SNAPSHOT_HEADER_BYTES = 11;
export const SNAPSHOT_PLAYER_BYTES = 37; // v13: +1 fx byte
/**
 * Own entry: +24 B for f64 pos/vel (v3), +8 B of health/ammo, +2 B of special-slot ammo (v6),
 * +1 B special weapon (v13), +2 B of slide timers (v9), +2 B of grenade/knife counts (v11) and
 * +1 B secondary, +3 B of jetpack state (v15).
 */
export const SNAPSHOT_OWN_EXTRA_BYTES = 43;
/** Own extras `specialMag` value meaning "no special gun carried". */
export const NO_SPECIAL_MAG = 255;
export const SNAPSHOT_DROP_BYTES = 15;
export const SNAPSHOT_SHOT_BYTES = 8;
/** Shots per snapshot beyond this are dropped (cosmetic only). */
export const MAX_SNAPSHOT_SHOTS = 255;
/** v11 projectile entry size. */
export const SNAPSHOT_PROJECTILE_BYTES = 22;
/** Projectiles per snapshot beyond this are dropped (the server keeps far fewer alive). */
export const MAX_SNAPSHOT_PROJECTILES = 255;
/** ProjectileEntry `stuckTo` value meaning "not stuck to a player". */
export const NO_STUCK_PLAYER = 255;
/** ProjectileEntry flags. */
export const ProjectileFlag = { Stuck: 1 << 0, Ended: 1 << 1 } as const;
export const PING_BYTES = 9;
export const PONG_BYTES = 13;

/** Encoder output. Backed by a plain ArrayBuffer so it can be passed to WebSocket.send directly. */
export type Bytes = Uint8Array<ArrayBuffer>;

type BinaryInput = ArrayBuffer | ArrayBufferView;

function toView(data: BinaryInput): DataView {
  if (data instanceof ArrayBuffer) return new DataView(data);
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

const clampInt = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, Math.round(Number.isFinite(v) ? v : 0)));

const classIndex = (cls: ClassId): number => CLASS_IDS.indexOf(cls);
const weaponIndex = (w: WeaponId): number => WEAPON_IDS.indexOf(w);

function classAt(i: number): ClassId {
  const c = CLASS_IDS[i];
  if (c === undefined) throw new ProtocolError(`bad class index ${i}`);
  return c;
}
const dropIndex = (cls: DropWeaponId): number => DROP_WEAPON_IDS.indexOf(cls);
function dropWeaponAt(i: number): DropWeaponId {
  const c = DROP_WEAPON_IDS[i];
  if (c === undefined) throw new ProtocolError(`bad drop weapon index ${i}`);
  return c;
}
function projectileKindAt(i: number): ProjectileKind {
  const k = PROJECTILE_KINDS[i];
  if (k === undefined) throw new ProtocolError(`bad projectile kind index ${i}`);
  return k;
}
function specialWeaponAt(i: number): SpecialWeaponId {
  const w = SPECIAL_WEAPON_IDS[i];
  if (w === undefined) throw new ProtocolError(`bad special weapon index ${i}`);
  return w;
}
function secondaryAt(i: number): SecondaryId {
  const w = SECONDARY_IDS[i];
  if (w === undefined) throw new ProtocolError(`bad secondary index ${i}`);
  return w;
}
function weaponAt(i: number): WeaponId {
  const w = WEAPON_IDS[i];
  if (w === undefined) throw new ProtocolError(`bad weapon index ${i}`);
  return w;
}

/** Little-endian cursor over a DataView. Bounds errors become ProtocolError. */
class Writer {
  o = 0;
  readonly v: DataView;
  readonly bytes: Bytes;
  constructor(size: number) {
    this.bytes = new Uint8Array(size);
    this.v = new DataView(this.bytes.buffer);
  }
  u8(x: number) {
    this.v.setUint8(this.o, x);
    this.o += 1;
  }
  i8(x: number) {
    this.v.setInt8(this.o, x);
    this.o += 1;
  }
  u16(x: number) {
    this.v.setUint16(this.o, x, true);
    this.o += 2;
  }
  i16(x: number) {
    this.v.setInt16(this.o, x, true);
    this.o += 2;
  }
  u32(x: number) {
    this.v.setUint32(this.o, x, true);
    this.o += 4;
  }
  f32(x: number) {
    this.v.setFloat32(this.o, x, true);
    this.o += 4;
  }
  f64(x: number) {
    this.v.setFloat64(this.o, x, true);
    this.o += 8;
  }
}

class Reader {
  o = 0;
  constructor(readonly v: DataView) {}
  need(n: number) {
    if (this.o + n > this.v.byteLength) throw new ProtocolError('message truncated');
  }
  u8() {
    this.need(1);
    return this.v.getUint8(this.o++);
  }
  i8() {
    this.need(1);
    return this.v.getInt8(this.o++);
  }
  u16() {
    this.need(2);
    const x = this.v.getUint16(this.o, true);
    this.o += 2;
    return x;
  }
  i16() {
    this.need(2);
    const x = this.v.getInt16(this.o, true);
    this.o += 2;
    return x;
  }
  u32() {
    this.need(4);
    const x = this.v.getUint32(this.o, true);
    this.o += 4;
    return x;
  }
  f32() {
    this.need(4);
    const x = this.v.getFloat32(this.o, true);
    this.o += 4;
    return x;
  }
  f64() {
    this.need(8);
    const x = this.v.getFloat64(this.o, true);
    this.o += 8;
    return x;
  }
  end() {
    if (this.o !== this.v.byteLength) throw new ProtocolError('trailing bytes');
  }
}

// ---------------------------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------------------------

/** Encodes up to INPUTS_PER_PACKET inputs (oldest first). Pass the last 3 inputs you sampled. */
export function encodeInput(inputs: readonly InputCmd[]): Bytes {
  if (inputs.length < 1 || inputs.length > INPUTS_PER_PACKET) {
    throw new ProtocolError(`Input packet needs 1..${INPUTS_PER_PACKET} inputs`);
  }
  const w = new Writer(2 + inputs.length * INPUT_ENTRY_BYTES);
  w.u8(BinaryMsgType.Input);
  w.u8(inputs.length);
  for (const c of inputs) {
    w.u32(c.seq >>> 0);
    w.u32(c.renderTick >>> 0);
    w.u16(c.buttons & 0xffff);
    w.f32(c.yaw);
    w.f32(c.pitch);
    w.i8(clampInt(c.moveX, -127, 127));
    w.i8(clampInt(c.moveZ, -127, 127));
  }
  return w.bytes;
}

function readInputBody(r: Reader): InputCmd[] {
  const count = r.u8();
  if (count < 1 || count > INPUTS_PER_PACKET) throw new ProtocolError(`bad input count ${count}`);
  const inputs: InputCmd[] = [];
  for (let i = 0; i < count; i++) {
    const seq = r.u32();
    const renderTick = r.u32();
    const buttons = r.u16();
    const yaw = r.f32();
    const pitch = r.f32();
    const moveX = Math.max(-127, r.i8());
    const moveZ = Math.max(-127, r.i8());
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch))
      throw new ProtocolError('non-finite angle');
    inputs.push({ seq, renderTick, buttons, yaw, pitch, moveX, moveZ });
  }
  return inputs;
}

// ---------------------------------------------------------------------------------------------
// Ping / Pong
// ---------------------------------------------------------------------------------------------

export function encodePing(clientTime: number): Bytes {
  const w = new Writer(PING_BYTES);
  w.u8(BinaryMsgType.Ping);
  w.f64(clientTime);
  return w.bytes;
}

export function encodePong(clientTime: number, serverTick: number): Bytes {
  const w = new Writer(PONG_BYTES);
  w.u8(BinaryMsgType.Pong);
  w.f64(clientTime);
  w.u32(serverTick >>> 0);
  return w.bytes;
}

// ---------------------------------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------------------------------

export function snapshotSize(s: Snapshot): number {
  const shots = Math.min(s.shots?.length ?? 0, MAX_SNAPSHOT_SHOTS);
  const projectiles = Math.min(s.projectiles?.length ?? 0, MAX_SNAPSHOT_PROJECTILES);
  // +1: the v5 shot count byte after the drops. +1: the v11 projectile count. +2: the pickup bits
  // at the end (u8 v6, u16 v10).
  let n =
    SNAPSHOT_HEADER_BYTES +
    s.drops.length * SNAPSHOT_DROP_BYTES +
    1 +
    shots * SNAPSHOT_SHOT_BYTES +
    1 +
    projectiles * SNAPSHOT_PROJECTILE_BYTES +
    2;
  for (const p of s.players) n += SNAPSHOT_PLAYER_BYTES + (p.own ? SNAPSHOT_OWN_EXTRA_BYTES : 0);
  return n;
}

/** Wraps `a` into [-range, range] and maps it to i16 (range = 32767). */
function quantizeAngle(a: number, range: number): number {
  const t = 2 * range;
  const w = a - t * Math.floor((a + range) / t);
  return clampInt(Math.round((w / range) * 32767), -32767, 32767);
}

function playerFlags(p: SnapshotPlayer): number {
  return (
    (p.alive ? PlayerFlag.Alive : 0) |
    (p.crouching ? PlayerFlag.Crouching : 0) |
    (p.sprinting ? PlayerFlag.Sprinting : 0) |
    (p.ads ? PlayerFlag.Ads : 0) |
    (p.reloading ? PlayerFlag.Reloading : 0) |
    (p.onLadder ? PlayerFlag.OnLadder : 0) |
    (p.spawnProtected ? PlayerFlag.SpawnProtected : 0) |
    (p.own ? PlayerFlag.Own : 0)
  );
}

/**
 * Encodes a snapshot for one receiver. Set `own` on exactly the receiver's entry.
 * Health/shield are rounded up, so a living player never shows 0.
 */
export function encodeSnapshot(s: Snapshot): Bytes {
  if (s.players.length > 255 || s.drops.length > 255) throw new ProtocolError('too many entities');
  const w = new Writer(snapshotSize(s));
  w.u8(BinaryMsgType.Snapshot);
  w.u32(s.tick >>> 0);
  w.u32(s.lastProcessedSeq >>> 0);
  w.u8(s.players.length);
  w.u8(s.drops.length);
  for (const p of s.players) {
    w.u8(p.id & 0xff);
    w.u8(playerFlags(p));
    // The receiver's own pos/vel go out at full precision (v3): client reconciliation replays from
    // them, and f32 rounding gets amplified by the character controller near walls.
    const num = p.own ? (x: number) => w.f64(x) : (x: number) => w.f32(x);
    num(p.pos.x);
    num(p.pos.y);
    num(p.pos.z);
    num(p.vel.x);
    num(p.vel.y);
    num(p.vel.z);
    w.f32(p.yaw);
    w.f32(p.pitch);
    w.u8(weaponIndex(p.weapon));
    w.u8(classIndex(p.cls));
    w.u8(
      (p.flaming ? PlayerFx.Flaming : 0) |
        (p.burning ? PlayerFx.Burning : 0) |
        (p.jetting ? PlayerFx.Jetting : 0),
    );
    if (p.own) {
      w.u8(clampInt(Math.ceil(p.own.health), 0, 255));
      w.u8(clampInt(Math.ceil(p.own.shield), 0, 255));
      w.u8(clampInt(p.own.mag, 0, 255));
      w.u16(clampInt(p.own.reserve, 0, 0xffff));
      w.u8(clampInt(p.own.pistolMag, 0, 255));
      w.u16(clampInt(p.own.pistolReserve, 0, 0xffff));
      const sp = p.own.special;
      w.u8(sp ? clampInt(sp.mag, 0, NO_SPECIAL_MAG - 1) : NO_SPECIAL_MAG);
      w.u8(sp ? clampInt(sp.reserve, 0, 255) : 0);
      w.u8(sp ? Math.max(0, SPECIAL_WEAPON_IDS.indexOf(sp.weapon)) : 0);
      w.u8(clampInt(p.own.slideTicks, 0, 255));
      w.u8(clampInt(p.own.slideCooldownTicks, 0, 255));
      w.u8(clampInt(p.own.grenades, 0, 255));
      w.u8(clampInt(p.own.knives, 0, 255));
      w.u8(Math.max(0, SECONDARY_IDS.indexOf(p.own.secondary)));
      w.u8(clampInt(p.own.jetFuel, 0, 255));
      w.u8(clampInt(p.own.jetTicks, 0, 255));
      w.u8(clampInt(p.own.jetDelayTicks, 0, 255));
    }
  }
  for (const d of s.drops) {
    w.u16(d.id & 0xffff);
    w.u8(dropIndex(d.cls));
    w.f32(d.pos.x);
    w.f32(d.pos.y);
    w.f32(d.pos.z);
  }
  const shots = (s.shots ?? []).slice(0, MAX_SNAPSHOT_SHOTS);
  w.u8(shots.length);
  for (const sh of shots) {
    w.u8(sh.shooterId & 0xff);
    w.u8(weaponIndex(sh.weapon));
    w.i16(quantizeAngle(sh.yaw, Math.PI));
    w.i16(quantizeAngle(sh.pitch, Math.PI / 2));
    w.u16(sh.hitDist === null ? 0 : clampInt(Math.round(sh.hitDist * 10), 1, 0xffff));
  }
  const projs = (s.projectiles ?? []).slice(0, MAX_SNAPSHOT_PROJECTILES);
  w.u8(projs.length);
  for (const pr of projs) writeProjectile(w, pr);
  w.u16((s.pickups ?? 0) & 0xffff);
  return w.bytes;
}

function writeProjectile(w: Writer, p: SnapshotProjectile): void {
  w.u16(p.id & 0xffff);
  w.u8(PROJECTILE_KINDS.indexOf(p.kind));
  w.u8(p.ownerId & 0xff);
  w.u8((p.stuck ? ProjectileFlag.Stuck : 0) | (p.ended ? ProjectileFlag.Ended : 0));
  w.u8(p.stuckTo === null ? NO_STUCK_PLAYER : clampInt(p.stuckTo, 0, NO_STUCK_PLAYER - 1));
  w.f32(p.pos.x);
  w.f32(p.pos.y);
  w.f32(p.pos.z);
  w.i16(quantizeAngle(p.yaw, Math.PI));
  w.i16(quantizeAngle(p.pitch, Math.PI / 2));
}

function readProjectile(r: Reader): SnapshotProjectile {
  const id = r.u16();
  const kind = projectileKindAt(r.u8());
  const ownerId = r.u8();
  const flags = r.u8();
  const stuckTo = r.u8();
  const pos = { x: r.f32(), y: r.f32(), z: r.f32() };
  const yaw = (r.i16() / 32767) * Math.PI;
  const pitch = (r.i16() / 32767) * (Math.PI / 2);
  return {
    id,
    kind,
    ownerId,
    pos,
    yaw,
    pitch,
    stuck: (flags & ProjectileFlag.Stuck) !== 0,
    stuckTo: stuckTo === NO_STUCK_PLAYER ? null : stuckTo,
    ended: (flags & ProjectileFlag.Ended) !== 0,
  };
}

function readSnapshotBody(r: Reader): Snapshot {
  const tick = r.u32();
  const lastProcessedSeq = r.u32();
  const playerCount = r.u8();
  const dropCount = r.u8();
  const players: SnapshotPlayer[] = [];
  for (let i = 0; i < playerCount; i++) {
    const id = r.u8();
    const flags = r.u8();
    const num = flags & PlayerFlag.Own ? () => r.f64() : () => r.f32();
    const pos = { x: num(), y: num(), z: num() };
    const vel = { x: num(), y: num(), z: num() };
    const yaw = r.f32();
    const pitch = r.f32();
    const weapon = weaponAt(r.u8());
    const cls = classAt(r.u8());
    const fx = r.u8();
    const p: SnapshotPlayer = {
      id,
      alive: (flags & PlayerFlag.Alive) !== 0,
      crouching: (flags & PlayerFlag.Crouching) !== 0,
      sprinting: (flags & PlayerFlag.Sprinting) !== 0,
      ads: (flags & PlayerFlag.Ads) !== 0,
      reloading: (flags & PlayerFlag.Reloading) !== 0,
      onLadder: (flags & PlayerFlag.OnLadder) !== 0,
      spawnProtected: (flags & PlayerFlag.SpawnProtected) !== 0,
      pos,
      vel,
      yaw,
      pitch,
      weapon,
      cls,
    };
    if (fx & PlayerFx.Flaming) p.flaming = true;
    if (fx & PlayerFx.Burning) p.burning = true;
    if (fx & PlayerFx.Jetting) p.jetting = true;
    if (flags & PlayerFlag.Own) {
      p.own = {
        health: r.u8(),
        shield: r.u8(),
        mag: r.u8(),
        reserve: r.u16(),
        pistolMag: r.u8(),
        pistolReserve: r.u16(),
        slideTicks: 0,
        slideCooldownTicks: 0,
        grenades: 0,
        knives: 0,
        secondary: 'pistol',
        jetFuel: 0,
        jetTicks: 0,
        jetDelayTicks: 0,
      };
      const specialMag = r.u8();
      const specialReserve = r.u8();
      const specialWeapon = specialWeaponAt(r.u8());
      if (specialMag !== NO_SPECIAL_MAG)
        p.own.special = { weapon: specialWeapon, mag: specialMag, reserve: specialReserve };
      p.own.slideTicks = r.u8();
      p.own.slideCooldownTicks = r.u8();
      p.own.grenades = r.u8();
      p.own.knives = r.u8();
      p.own.secondary = secondaryAt(r.u8());
      p.own.jetFuel = r.u8();
      p.own.jetTicks = r.u8();
      p.own.jetDelayTicks = r.u8();
    }
    players.push(p);
  }
  const drops: SnapshotDrop[] = [];
  for (let i = 0; i < dropCount; i++) {
    const id = r.u16();
    const cls = dropWeaponAt(r.u8());
    drops.push({ id, cls, pos: { x: r.f32(), y: r.f32(), z: r.f32() } });
  }
  const snap: Snapshot = { tick, lastProcessedSeq, players, drops };
  const shotCount = r.u8();
  if (shotCount > 0) {
    snap.shots = [];
    for (let i = 0; i < shotCount; i++) {
      const shooterId = r.u8();
      const weapon = weaponAt(r.u8());
      const yaw = (r.i16() / 32767) * Math.PI;
      const pitch = (r.i16() / 32767) * (Math.PI / 2);
      const dm = r.u16();
      snap.shots.push({ shooterId, weapon, yaw, pitch, hitDist: dm === 0 ? null : dm / 10 });
    }
  }
  const projectileCount = r.u8();
  if (projectileCount > 0) {
    snap.projectiles = [];
    for (let i = 0; i < projectileCount; i++) snap.projectiles.push(readProjectile(r));
  }
  const pickups = r.u16();
  if (pickups !== 0) snap.pickups = pickups;
  return snap;
}

// ---------------------------------------------------------------------------------------------
// Decoders (by direction). Throw ProtocolError on malformed input.
// ---------------------------------------------------------------------------------------------

/** Server side: decode a binary frame from a client. */
export function decodeClientBinary(data: BinaryInput): ClientBinaryMessage {
  const r = new Reader(toView(data));
  const type = r.u8();
  let msg: ClientBinaryMessage;
  switch (type) {
    case BinaryMsgType.Input:
      msg = { t: 'input', inputs: readInputBody(r) };
      break;
    case BinaryMsgType.Ping:
      msg = { t: 'ping', clientTime: r.f64() };
      break;
    default:
      throw new ProtocolError(`unknown client binary type ${type}`);
  }
  r.end();
  return msg;
}

/** Client side: decode a binary frame from the server. */
export function decodeServerBinary(data: BinaryInput): ServerBinaryMessage {
  const r = new Reader(toView(data));
  const type = r.u8();
  let msg: ServerBinaryMessage;
  switch (type) {
    case BinaryMsgType.Snapshot:
      msg = { t: 'snapshot', ...readSnapshotBody(r) };
      break;
    case BinaryMsgType.Pong:
      msg = { t: 'pong', clientTime: r.f64(), serverTick: r.u32() };
      break;
    default:
      throw new ProtocolError(`unknown server binary type ${type}`);
  }
  r.end();
  return msg;
}

/** Convenience wrappers for tests and tools. */
export const decodeInput = (data: BinaryInput): InputCmd[] => {
  const m = decodeClientBinary(data);
  if (m.t !== 'input') throw new ProtocolError('not an Input');
  return m.inputs;
};
export const decodeSnapshot = (data: BinaryInput): Snapshot => {
  const m = decodeServerBinary(data);
  if (m.t !== 'snapshot') throw new ProtocolError('not a Snapshot');
  const { t: _t, ...snap } = m;
  return snap;
};
