import { describe, expect, it } from 'vitest';
import {
  BinaryMsgType,
  Button,
  INPUT_ENTRY_BYTES,
  PROTOCOL_VERSION,
  PlayerFx,
  ProtocolError,
  SNAPSHOT_DROP_BYTES,
  SNAPSHOT_HEADER_BYTES,
  SNAPSHOT_OWN_EXTRA_BYTES,
  SNAPSHOT_PLAYER_BYTES,
  SNAPSHOT_PROJECTILE_BYTES,
  SNAPSHOT_SHOT_BYTES,
  BUTTONS_MASK,
  decodeClientMessage,
  decodeInput,
  decodeServerMessage,
  decodeSnapshot,
  encodeInput,
  encodeJson,
  encodePing,
  encodePong,
  encodeSnapshot,
  sanitizeChatText,
  snapshotSize,
} from './index';
import { CHAT } from '../config/chat';
import { WEAPON_IDS } from '../config/weapons';
import type { InputCmd, LobbyStateData, ServerJsonMessage, Snapshot } from './index';

const f = Math.fround;

const input = (seq: number, over: Partial<InputCmd> = {}): InputCmd => ({
  seq,
  renderTick: 1000 + seq,
  buttons: Button.Fire | Button.Ads | Button.SelectPistol,
  yaw: f(1.2345),
  pitch: f(-0.5),
  moveX: -127,
  moveZ: 127,
  ...over,
});

describe('protocol version', () => {
  it('is 15 (v15: Revolver + secondary choice, jetpack)', () => expect(PROTOCOL_VERSION).toBe(15));
});

describe('Input', () => {
  it('round-trips a batch of the last 3 inputs, oldest first', () => {
    const batch = [input(41), input(42, { buttons: 0, moveX: 0 }), input(43, { moveZ: -64 })];
    const bytes = encodeInput(batch);
    expect(bytes[0]).toBe(BinaryMsgType.Input);
    expect(bytes.byteLength).toBe(2 + 3 * INPUT_ENTRY_BYTES);
    expect(decodeInput(bytes)).toEqual(batch);
  });

  it('carries the v11 throw buttons inside BUTTONS_MASK', () => {
    expect(Button.ThrowGrenade).toBe(1 << 12);
    expect(Button.ThrowKnife).toBe(1 << 13);
    expect(BUTTONS_MASK & (Button.ThrowGrenade | Button.ThrowKnife)).toBe(
      Button.ThrowGrenade | Button.ThrowKnife,
    );
    expect(BUTTONS_MASK & (1 << 14)).toBe(0);
    const one = [input(5, { buttons: Button.ThrowKnife | Button.Fire })];
    expect(decodeInput(encodeInput(one))).toEqual(one);
  });

  it('round-trips a single input and max u32 values', () => {
    const one = [input(0xffffffff, { renderTick: 0xffffffff, buttons: 0x7ff })];
    expect(decodeInput(encodeInput(one))).toEqual(one);
  });

  it('clamps move axes to -127..127 and rounds', () => {
    const [d] = decodeInput(encodeInput([input(1, { moveX: -500, moveZ: 99.6 })]));
    expect(d?.moveX).toBe(-127);
    expect(d?.moveZ).toBe(100);
  });

  it('rejects empty or oversized batches', () => {
    expect(() => encodeInput([])).toThrow(ProtocolError);
    expect(() => encodeInput([input(1), input(2), input(3), input(4)])).toThrow(ProtocolError);
  });

  it('rejects truncated and padded frames', () => {
    const bytes = encodeInput([input(1)]);
    expect(() => decodeClientMessage(bytes.subarray(0, bytes.length - 1))).toThrow(ProtocolError);
    const padded = new Uint8Array(bytes.length + 1);
    padded.set(bytes);
    expect(() => decodeClientMessage(padded)).toThrow(ProtocolError);
    expect(() => decodeClientMessage(new Uint8Array([BinaryMsgType.Input, 9]))).toThrow(
      ProtocolError,
    );
    expect(() => decodeClientMessage(new Uint8Array([200]))).toThrow(ProtocolError);
  });

  it('decodes from an ArrayBuffer or a sliced view', () => {
    const bytes = encodeInput([input(5)]);
    const big = new Uint8Array(bytes.length + 10);
    big.set(bytes, 7);
    expect(decodeInput(big.subarray(7, 7 + bytes.length))).toEqual([input(5)]);
    expect(decodeInput(bytes.slice().buffer)).toEqual([input(5)]);
  });
});

describe('Ping / Pong', () => {
  it('round-trips', () => {
    expect(decodeClientMessage(encodePing(123456.789))).toEqual({
      t: 'ping',
      clientTime: 123456.789,
    });
    expect(decodeServerMessage(encodePong(98765.4321, 4242))).toEqual({
      t: 'pong',
      clientTime: 98765.4321,
      serverTick: 4242,
    });
  });
});

describe('Snapshot', () => {
  const snap: Snapshot = {
    tick: 123456,
    lastProcessedSeq: 7890,
    players: [
      {
        id: 1,
        alive: true,
        crouching: false,
        sprinting: true,
        ads: false,
        reloading: true,
        onLadder: false,
        spawnProtected: true,
        pos: { x: f(1.5), y: 0, z: f(-12.25) },
        vel: { x: f(0.1), y: f(-3.3), z: 7.5 },
        yaw: f(3.1), // radians
        pitch: f(-0.2),
        weapon: 'pistol',
        cls: 'smg',
        own: {
          health: 73,
          shield: 0,
          mag: 11,
          reserve: 36,
          pistolMag: 12,
          pistolReserve: 300,
          slideTicks: 42,
          slideCooldownTicks: 7,
          grenades: 1,
          knives: 0,
          secondary: 'pistol',
          jetFuel: 54,
          jetTicks: 0,
          jetDelayTicks: 12,
        },
      },
      {
        id: 4,
        alive: false,
        crouching: true,
        sprinting: false,
        ads: true,
        reloading: false,
        onLadder: true,
        spawnProtected: false,
        pos: { x: f(-20.1), y: 3.5, z: f(30.7) },
        vel: { x: 0, y: 0, z: 0 },
        yaw: 0,
        pitch: f(1.5),
        weapon: 'sniper',
        cls: 'sniper',
      },
    ],
    drops: [
      { id: 65535, cls: 'ar', pos: { x: f(2.2), y: 0, z: f(-4.4) } },
      { id: 0, cls: 'sniper', pos: { x: 0, y: f(3.5), z: 0 } },
    ],
  };

  it('round-trips players (with own extras on one entry) and drops', () => {
    const bytes = encodeSnapshot(snap);
    expect(bytes[0]).toBe(BinaryMsgType.Snapshot);
    expect(bytes.byteLength).toBe(
      SNAPSHOT_HEADER_BYTES +
        2 * SNAPSHOT_PLAYER_BYTES +
        SNAPSHOT_OWN_EXTRA_BYTES +
        2 * SNAPSHOT_DROP_BYTES +
        1 + // v5 shot count
        1 + // v11 projectile count
        2, // v10 pickup bits (u16)
    );
    expect(decodeSnapshot(bytes)).toEqual(snap);
  });

  it('sends the own entry pos/vel at full precision and remote entries as f32 (v3)', () => {
    const exact = { x: 0.1, y: 1 / 3, z: -12.345678901234 };
    const s: Snapshot = {
      ...snap,
      players: [
        { ...snap.players[0]!, pos: exact, vel: { x: Math.PI, y: -0.7, z: 1e-9 } },
        { ...snap.players[1]!, pos: exact, vel: { x: Math.PI, y: 0, z: 0 } },
      ],
    };
    const [own, remote] = decodeSnapshot(encodeSnapshot(s)).players;
    expect(own!.pos).toEqual(exact);
    expect(own!.vel).toEqual({ x: Math.PI, y: -0.7, z: 1e-9 });
    expect(remote!.pos).toEqual({ x: f(0.1), y: f(1 / 3), z: f(-12.345678901234) });
    expect(remote!.vel.x).toBe(f(Math.PI));
    expect(remote!.pos.x).not.toBe(0.1);
  });

  it('round-trips shots (v5) with quantized angles and decimeter hit distance', () => {
    const s: Snapshot = {
      ...snap,
      shots: [
        { shooterId: 4, weapon: 'smg', yaw: 2.5, pitch: -0.3, hitDist: 12.34 },
        { shooterId: 1, weapon: 'sniper', yaw: -3.1, pitch: 1.4, hitDist: null },
        { shooterId: 4, weapon: 'smg', yaw: 3.5, pitch: 0, hitDist: 6553.5 }, // yaw wraps
      ],
    };
    const bytes = encodeSnapshot(s);
    const shots = decodeSnapshot(bytes).shots!;
    expect(shots).toHaveLength(3);
    expect(shots[0]!.shooterId).toBe(4);
    expect(shots[0]!.weapon).toBe('smg');
    expect(shots[0]!.yaw).toBeCloseTo(2.5, 3);
    expect(shots[0]!.pitch).toBeCloseTo(-0.3, 3);
    expect(shots[0]!.hitDist).toBeCloseTo(12.3, 5);
    expect(shots[1]!.hitDist).toBeNull();
    expect(shots[1]!.yaw).toBeCloseTo(-3.1, 3);
    expect(shots[1]!.pitch).toBeCloseTo(1.4, 3);
    expect(shots[2]!.yaw).toBeCloseTo(3.5 - 2 * Math.PI, 3);
    expect(bytes.byteLength).toBe(encodeSnapshot(snap).byteLength + 3 * SNAPSHOT_SHOT_BYTES);
  });

  it('round-trips the Super Shotgun (v6): held weapon, special ammo, a shotgun drop, pickup bits', () => {
    const s: Snapshot = {
      ...snap,
      players: [
        {
          ...snap.players[0]!,
          weapon: 'shotgun',
          own: { ...snap.players[0]!.own!, special: { weapon: 'rocket', mag: 2, reserve: 2 } },
        },
        { ...snap.players[1]!, weapon: 'shotgun' },
      ],
      drops: [...snap.drops, { id: 7, cls: 'shotgun', pos: { x: 1, y: 0, z: f(2.5) } }],
      shots: [{ shooterId: 4, weapon: 'shotgun', yaw: 0, pitch: 0, hitDist: null }],
      pickups: 0b101,
    };
    const bytes = encodeSnapshot(s);
    expect(decodeSnapshot(bytes)).toEqual(s);
    // Same size as without a special gun: the two special bytes and the pickup bits are always sent.
    expect(bytes.byteLength).toBe(
      encodeSnapshot(snap).byteLength + SNAPSHOT_DROP_BYTES + SNAPSHOT_SHOT_BYTES,
    );
    expect(decodeSnapshot(bytes).pickups).toBe(0b101);
  });

  it('round-trips v12: the shotgun as a class, the rocket launcher, a rocket drop, shot and projectile', () => {
    const s: Snapshot = {
      ...snap,
      players: [
        {
          ...snap.players[0]!,
          cls: 'shotgun',
          weapon: 'rocket',
          own: {
            ...snap.players[0]!.own!,
            mag: 2,
            reserve: 8,
            special: { weapon: 'rocket', mag: 1, reserve: 2 },
          },
        },
        { ...snap.players[1]!, cls: 'shotgun', weapon: 'shotgun' },
      ],
      drops: [
        { id: 8, cls: 'rocket', pos: { x: 1, y: 0, z: f(2.5) } },
        { id: 9, cls: 'shotgun', pos: { x: 0, y: 0, z: 0 } },
      ],
      shots: [{ shooterId: 4, weapon: 'rocket', yaw: 0, pitch: 0, hitDist: null }],
      projectiles: [
        {
          id: 300,
          kind: 'rocket',
          ownerId: 4,
          pos: { x: f(1.5), y: f(2.25), z: f(-7.75) },
          yaw: 0,
          pitch: 0,
          stuck: false,
          stuckTo: null,
          ended: true,
        },
      ],
      pickups: 0b1,
    };
    const bytes = encodeSnapshot(s);
    expect(decodeSnapshot(bytes)).toEqual(s);
    // Wire indices: class shotgun = 3, weapon rocket = 5, drop rocket = 4, projectile rocket = 2.
    const projKindAt = bytes.byteLength - 2 - SNAPSHOT_PROJECTILE_BYTES + 2;
    expect(bytes[projKindAt]).toBe(2);
  });

  it('round-trips v13: the flamethrower, its fuel, a flamethrower drop, and the flaming/burning bits', () => {
    const s: Snapshot = {
      ...snap,
      players: [
        {
          ...snap.players[0]!,
          weapon: 'flamethrower',
          flaming: true,
          own: {
            ...snap.players[0]!.own!,
            special: { weapon: 'flamethrower', mag: 57, reserve: 0 },
          },
        },
        { ...snap.players[1]!, weapon: 'flamethrower', flaming: true, burning: true },
      ],
      drops: [{ id: 8, cls: 'flamethrower', pos: { x: 1, y: 0, z: f(2.5) } }],
      pickups: 0b11,
    };
    const bytes = encodeSnapshot(s);
    const back = decodeSnapshot(bytes);
    expect(back).toEqual(s);
    expect(back.players[0]!.burning).toBeUndefined();
    expect('flaming' in decodeSnapshot(encodeSnapshot(snap)).players[1]!).toBe(false);
    // Wire indices: weapon flamethrower = 6 (byte before cls, then the fx byte), drop flamethrower = 5.
    const p1 = SNAPSHOT_HEADER_BYTES + SNAPSHOT_PLAYER_BYTES + SNAPSHOT_OWN_EXTRA_BYTES;
    expect(bytes[p1 + SNAPSHOT_PLAYER_BYTES - 3]).toBe(6);
    expect(bytes[p1 + SNAPSHOT_PLAYER_BYTES - 1]).toBe(0b11);
    expect(bytes[p1 + SNAPSHOT_PLAYER_BYTES + 2]).toBe(5);
    // A carried rocket launcher still says which gun it is.
    const rocket: Snapshot = {
      ...snap,
      players: [
        {
          ...snap.players[0]!,
          own: { ...snap.players[0]!.own!, special: { weapon: 'rocket', mag: 1, reserve: 2 } },
        },
      ],
    };
    expect(decodeSnapshot(encodeSnapshot(rocket)).players[0]!.own!.special).toEqual({
      weapon: 'rocket',
      mag: 1,
      reserve: 2,
    });
  });

  it('round-trips v15: the revolver (weapon 7) held and carried as the own secondary', () => {
    const s: Snapshot = {
      ...snap,
      players: [
        {
          ...snap.players[0]!,
          weapon: 'revolver',
          own: { ...snap.players[0]!.own!, pistolMag: 6, pistolReserve: 18, secondary: 'revolver' },
        },
        { ...snap.players[1]!, weapon: 'revolver' },
      ],
    };
    const bytes = encodeSnapshot(s);
    expect(decodeSnapshot(bytes)).toEqual(s);
    expect(bytes.byteLength).toBe(snapshotSize(s));
    // Weapon index 7 (appended, older indices unchanged); the own entry's last byte is the
    // secondary index (1 = revolver).
    expect(WEAPON_IDS.indexOf('revolver')).toBe(7);
    expect(WEAPON_IDS.slice(0, 7)).toEqual([
      'sniper',
      'ar',
      'smg',
      'pistol',
      'shotgun',
      'rocket',
      'flamethrower',
    ]);
    const ownEnd = SNAPSHOT_HEADER_BYTES + SNAPSHOT_PLAYER_BYTES + SNAPSHOT_OWN_EXTRA_BYTES;
    expect(bytes[ownEnd - 4]).toBe(1); // secondary, then the 3 jet bytes
    expect(bytes[ownEnd + SNAPSHOT_PLAYER_BYTES - 3]).toBe(7);
    // The pistol is secondary index 0.
    const back = decodeSnapshot(encodeSnapshot(snap));
    expect(back.players[0]!.own!.secondary).toBe('pistol');
    // An unknown secondary index is a protocol error.
    const bad = encodeSnapshot(s);
    bad[ownEnd - 4] = 9;
    expect(() => decodeSnapshot(bad)).toThrow(ProtocolError);
  });

  it('tells "no special gun" from an empty one, and "no pickups present" decodes as absent', () => {
    const own = snap.players[0]!.own!;
    const withEmpty: Snapshot = {
      ...snap,
      players: [
        { ...snap.players[0]!, own: { ...own, special: { weapon: 'rocket', mag: 0, reserve: 0 } } },
      ],
    };
    expect(decodeSnapshot(encodeSnapshot(withEmpty)).players[0]!.own!.special).toEqual({
      weapon: 'rocket',
      mag: 0,
      reserve: 0,
    });
    const none = decodeSnapshot(encodeSnapshot(snap));
    expect(none.players[0]!.own!.special).toBeUndefined();
    expect('special' in none.players[0]!.own!).toBe(false);
    expect(none.pickups).toBeUndefined();
    expect(decodeSnapshot(encodeSnapshot({ ...snap, pickups: 0 })).pickups).toBeUndefined();
    expect(decodeSnapshot(encodeSnapshot({ ...snap, pickups: 0xff })).pickups).toBe(0xff);
    // v10: u16, health packs in bits 8..15.
    expect(decodeSnapshot(encodeSnapshot({ ...snap, pickups: 0x8105 })).pickups).toBe(0x8105);
    expect(decodeSnapshot(encodeSnapshot({ ...snap, pickups: 0xff00 })).pickups).toBe(0xff00);
  });

  it('round-trips the slide timers in the own entry (v9) and clamps them to a byte', () => {
    const own = snap.players[0]!.own!;
    const sliding: Snapshot = {
      ...snap,
      players: [{ ...snap.players[0]!, own: { ...own, slideTicks: 60, slideCooldownTicks: 0 } }],
    };
    expect(decodeSnapshot(encodeSnapshot(sliding)).players[0]!.own).toMatchObject({
      slideTicks: 60,
      slideCooldownTicks: 0,
    });
    const big: Snapshot = {
      ...snap,
      players: [{ ...snap.players[0]!, own: { ...own, slideTicks: 999, slideCooldownTicks: -3 } }],
    };
    expect(decodeSnapshot(encodeSnapshot(big)).players[0]!.own).toMatchObject({
      slideTicks: 255,
      slideCooldownTicks: 0,
    });
    // The two slide bytes come right before the v11 grenade/knife counts, then the v15 secondary
    // and the v15 jet bytes.
    const bytes = encodeSnapshot(sliding);
    const ownEnd = SNAPSHOT_HEADER_BYTES + SNAPSHOT_PLAYER_BYTES + SNAPSHOT_OWN_EXTRA_BYTES;
    expect([bytes[ownEnd - 8], bytes[ownEnd - 7]]).toEqual([60, 0]);
    expect([bytes[ownEnd - 6], bytes[ownEnd - 5]]).toEqual([1, 0]);
    expect(bytes[ownEnd - 4]).toBe(0); // secondary: pistol
    expect([bytes[ownEnd - 3], bytes[ownEnd - 2], bytes[ownEnd - 1]]).toEqual([54, 0, 12]);
  });

  it('round-trips the jetpack state (v15): own fuel/held-ticks/delay bytes and the jetting fx bit', () => {
    const own = snap.players[0]!.own!;
    const s: Snapshot = {
      ...snap,
      players: [
        {
          ...snap.players[0]!,
          jetting: true,
          own: { ...own, jetFuel: 30, jetTicks: 27, jetDelayTicks: 24 },
        },
        { ...snap.players[1]!, jetting: true, burning: true },
      ],
    };
    const back = decodeSnapshot(encodeSnapshot(s));
    expect(back.players[0]!.jetting).toBe(true);
    expect(back.players[0]!.own).toMatchObject({ jetFuel: 30, jetTicks: 27, jetDelayTicks: 24 });
    expect(back.players[1]!.jetting).toBe(true);
    expect(back.players[1]!.burning).toBe(true);
    expect(back.players[1]!.flaming).toBeUndefined();
    // Absent when off; clamped to a byte.
    expect('jetting' in decodeSnapshot(encodeSnapshot(snap)).players[1]!).toBe(false);
    const big: Snapshot = {
      ...snap,
      players: [{ ...snap.players[0]!, own: { ...own, jetFuel: 999, jetTicks: -1 } }],
    };
    expect(decodeSnapshot(encodeSnapshot(big)).players[0]!.own).toMatchObject({
      jetFuel: 255,
      jetTicks: 0,
    });
    // fx byte: bit 2 = jetting (the byte after cls, the last byte of the remote entry).
    const bytes = encodeSnapshot({ ...snap, players: [{ ...snap.players[1]!, jetting: true }] });
    expect(bytes[SNAPSHOT_HEADER_BYTES + SNAPSHOT_PLAYER_BYTES - 1]).toBe(PlayerFx.Jetting);
  });

  it('round-trips the grenade and knife counts in the own entry (v11)', () => {
    const own = snap.players[0]!.own!;
    const s: Snapshot = {
      ...snap,
      players: [{ ...snap.players[0]!, own: { ...own, grenades: 0, knives: 1 } }],
    };
    expect(decodeSnapshot(encodeSnapshot(s)).players[0]!.own).toMatchObject({
      grenades: 0,
      knives: 1,
    });
  });

  it('round-trips projectiles (v11): kind, owner, flags, stuck player, quantized direction', () => {
    const s: Snapshot = {
      ...snap,
      shots: [{ shooterId: 4, weapon: 'ar', yaw: 0, pitch: 0, hitDist: null }],
      projectiles: [
        {
          id: 65535,
          kind: 'grenade',
          ownerId: 1,
          pos: { x: f(3.25), y: f(1.1), z: f(-7.5) },
          yaw: 1.25,
          pitch: -0.4,
          stuck: true,
          stuckTo: 4,
          ended: false,
        },
        {
          id: 3,
          kind: 'knife',
          ownerId: 4,
          pos: { x: 0, y: f(2.5), z: 0 },
          yaw: -3,
          pitch: 0.2,
          stuck: false,
          stuckTo: null,
          ended: false,
        },
        {
          id: 4,
          kind: 'grenade',
          ownerId: 4,
          pos: { x: 1, y: 0, z: 1 },
          yaw: 0,
          pitch: 0,
          stuck: true,
          stuckTo: null,
          ended: true,
        },
      ],
      pickups: 0x0101,
    };
    const bytes = encodeSnapshot(s);
    expect(bytes.byteLength).toBe(
      encodeSnapshot(snap).byteLength + SNAPSHOT_SHOT_BYTES + 3 * SNAPSHOT_PROJECTILE_BYTES,
    );
    const d = decodeSnapshot(bytes);
    expect(d.pickups).toBe(0x0101);
    expect(d.shots).toHaveLength(1);
    const ps = d.projectiles!;
    expect(ps).toHaveLength(3);
    for (let i = 0; i < 3; i++) {
      const a = ps[i]!;
      const b = s.projectiles![i]!;
      expect({ ...a, yaw: 0, pitch: 0 }).toEqual({ ...b, yaw: 0, pitch: 0 });
      expect(a.yaw).toBeCloseTo(b.yaw, 3);
      expect(a.pitch).toBeCloseTo(b.pitch, 3);
    }
  });

  it('omits projectiles when there are none and rejects a bad throwable kind', () => {
    expect(
      decodeSnapshot(encodeSnapshot({ ...snap, projectiles: [] })).projectiles,
    ).toBeUndefined();
    const one: Snapshot = {
      tick: 1,
      lastProcessedSeq: 0,
      players: [],
      drops: [],
      projectiles: [
        {
          id: 1,
          kind: 'knife',
          ownerId: 0,
          pos: { x: 0, y: 0, z: 0 },
          yaw: 0,
          pitch: 0,
          stuck: false,
          stuckTo: null,
          ended: false,
        },
      ],
    };
    const bytes = encodeSnapshot(one);
    // Header, shot count (0), projectile count, then the entry: u16 id, then the kind byte.
    bytes[SNAPSHOT_HEADER_BYTES + 1 + 1 + 2] = 9;
    expect(() => decodeSnapshot(bytes)).toThrow(ProtocolError);
  });

  it('rejects a drop weapon index past the table', () => {
    const bytes = encodeSnapshot({ ...snap, players: [], drops: [snap.drops[0]!] });
    bytes[SNAPSHOT_HEADER_BYTES + 2] = 9; // drop entry: u16 id, then the weapon byte
    expect(() => decodeSnapshot(bytes)).toThrow(ProtocolError);
  });

  it('omits shots when there are none (decodes as absent)', () => {
    expect(decodeSnapshot(encodeSnapshot({ ...snap, shots: [] })).shots).toBeUndefined();
  });

  it('decodes through decodeServerMessage with t = snapshot', () => {
    const m = decodeServerMessage(encodeSnapshot(snap));
    expect(m.t).toBe('snapshot');
  });

  it('round-trips an empty snapshot', () => {
    const empty: Snapshot = { tick: 0, lastProcessedSeq: 0, players: [], drops: [] };
    expect(decodeSnapshot(encodeSnapshot(empty))).toEqual(empty);
  });

  it('rounds health and shield up and clamps', () => {
    const p = snap.players[0]!;
    const s: Snapshot = {
      ...snap,
      players: [{ ...p, own: { ...p.own!, health: 0.2, shield: 49.1, reserve: 1e9 } }],
      drops: [],
    };
    const own = decodeSnapshot(encodeSnapshot(s)).players[0]?.own;
    expect(own?.health).toBe(1);
    expect(own?.shield).toBe(50);
    expect(own?.reserve).toBe(0xffff);
  });

  it('stays near the doc 04 bandwidth estimate for 6 players + 12 drops', () => {
    const base = snap.players[1]!;
    const six: Snapshot = {
      ...snap,
      players: Array.from({ length: 6 }, (_, i) => ({
        ...base,
        id: i,
        ...(i === 0 ? { own: snap.players[0]!.own! } : {}),
      })),
      drops: Array.from({ length: 12 }, (_, i) => ({ ...snap.drops[0]!, id: i })),
    };
    expect(encodeSnapshot(six).byteLength).toBeLessThan(465); // v13: +1 fx byte per player, +1 own; v15: +4 own
  });

  it('rejects bad class/weapon indexes', () => {
    const bytes = encodeSnapshot(snap);
    const bad = bytes.slice();
    // weapon byte of the first (own) player: header + id + flags + 6 f64 + yaw/pitch f32
    bad[SNAPSHOT_HEADER_BYTES + 2 + 48 + 8] = 99;
    expect(() => decodeSnapshot(bad)).toThrow(ProtocolError);
  });
});

describe('sanitizeChatText (v8)', () => {
  it('trims, collapses whitespace and strips control / bidi characters', () => {
    expect(sanitizeChatText('  hello   world  ')).toBe('hello world');
    expect(sanitizeChatText('a\nb\tc\r\u0000d\u0007e')).toBe('a b c d e');
    expect(sanitizeChatText('x\u202ey\u2066z\u2028w\u009b')).toBe('x y z w');
    expect(sanitizeChatText(' \n\t\u0001 ')).toBe('');
    expect(sanitizeChatText('<img src=x>')).toBe('<img src=x>'); // rendered as text by the client
  });

  it('caps the length in code points without splitting a surrogate pair', () => {
    expect(sanitizeChatText('a'.repeat(500))).toBe('a'.repeat(CHAT.maxChars));
    const emoji = '\ud83d\ude00'.repeat(CHAT.maxChars + 5);
    const out = sanitizeChatText(emoji);
    expect(Array.from(out)).toHaveLength(CHAT.maxChars);
    expect(out).toBe('\ud83d\ude00'.repeat(CHAT.maxChars));
    expect(sanitizeChatText('ab cd', 3)).toBe('ab');
  });
});

describe('JSON messages', () => {
  it('round-trips client messages', () => {
    const msgs = [
      { t: 'join', protocolVersion: PROTOCOL_VERSION, nickname: 'Ace_1', inviteCode: 'abc' },
      { t: 'selectClass', cls: 'sniper' },
      { t: 'selectSecondary', secondary: 'pistol' },
      { t: 'selectSecondary', secondary: 'revolver' },
      { t: 'selectColor', color: 0 },
      { t: 'selectColor', color: 7 },
      { t: 'updateSettings', map: 'desert-outpost', scoreLimit: 25, timeLimitSec: 600 },
      { t: 'updateSettings', mode: 'ffa', map: 'drydock', scoreLimit: 20, timeLimitSec: 600 },
      { t: 'updateSettings', mode: 'tdm', map: 'drydock', scoreLimit: 40, timeLimitSec: 600 },
      { t: 'selectTeam', team: 'red' },
      { t: 'selectTeam', team: 'blue' },
      { t: 'startMatch' },
      { t: 'kick', playerId: 3 },
      { t: 'chat', text: 'gg <b>wp</b> \u00e9\ud83d\ude00' },
      { t: 'chat', text: '' },
    ] as const;
    for (const m of msgs) expect(decodeClientMessage(encodeJson(m))).toEqual(m);
  });

  it('strips unknown fields from client messages', () => {
    expect(decodeClientMessage('{"t":"selectClass","cls":"ar","evil":1}')).toEqual({
      t: 'selectClass',
      cls: 'ar',
    });
    expect(decodeClientMessage('{"t":"selectColor","color":3,"evil":1}')).toEqual({
      t: 'selectColor',
      color: 3,
    });
    expect(decodeClientMessage('{"t":"selectTeam","team":"blue","id":2}')).toEqual({
      t: 'selectTeam',
      team: 'blue',
    });
    // v8: a client-sent `from` is dropped (the server stamps it).
    expect(decodeClientMessage('{"t":"chat","text":"hi","from":9}')).toEqual({
      t: 'chat',
      text: 'hi',
    });
  });

  it('rejects malformed client messages', () => {
    for (const bad of [
      'not json',
      '{"t":"kick"}',
      '{"t":"kick","playerId":"3"}',
      '{"t":"kick","playerId":1.5}',
      '{"t":"kick","playerId":256}',
      '[]',
      '{}',
      '{"t":"nope"}',
      '{"t":"selectClass","cls":"pistol"}',
      '{"t":"selectClass","cls":"revolver"}',
      '{"t":"selectSecondary"}',
      '{"t":"selectSecondary","secondary":"sniper"}',
      '{"t":"selectSecondary","secondary":1}',
      '{"t":"selectSecondary","secondary":"Revolver"}',
      '{"t":"selectColor"}',
      '{"t":"selectColor","color":"2"}',
      '{"t":"selectColor","color":-1}',
      '{"t":"selectColor","color":2.5}',
      '{"t":"selectColor","color":256}',
      '{"t":"chat"}',
      '{"t":"chat","text":5}',
      '{"t":"chat","text":null}',
      `{"t":"chat","text":"${'x'.repeat(2000)}"}`,
      '{"t":"join","nickname":"a"}',
      '{"t":"updateSettings","map":"x","scoreLimit":"20","timeLimitSec":600}',
      '{"t":"updateSettings","mode":"ctf","map":"x","scoreLimit":20,"timeLimitSec":600}',
      '{"t":"updateSettings","mode":1,"map":"x","scoreLimit":20,"timeLimitSec":600}',
      '{"t":"selectTeam"}',
      '{"t":"selectTeam","team":"green"}',
      '{"t":"selectTeam","team":0}',
      `{"t":"startMatch","pad":"${'x'.repeat(2000)}"}`,
    ]) {
      expect(() => decodeClientMessage(bad), bad.slice(0, 40)).toThrow(ProtocolError);
    }
  });

  it('round-trips server messages', () => {
    const lobby: LobbyStateData = {
      phase: 'lobby',
      hostId: 1,
      players: [
        { id: 1, nickname: 'Ace', cls: 'ar', secondary: 'pistol', color: 0 },
        { id: 2, nickname: 'Bo', cls: 'smg', secondary: 'revolver', color: 7 },
      ],
      settings: { map: 'desert-outpost', scoreLimit: 20, timeLimitSec: 600 },
    };
    const msgs: ServerJsonMessage[] = [
      { t: 'welcome', playerId: 1, tickRate: 60, snapshotRate: 30, serverTick: 5, lobby },
      { t: 'joinRejected', reason: 'full' },
      { t: 'kicked' },
      { t: 'chat', from: 3, text: 'nice shot' },
      {
        t: 'scoreboard',
        scores: [
          { id: 1, kills: 7, deaths: 2, damage: 1450, pingMs: 38 },
          { id: 4, kills: 0, deaths: 0, damage: 0, pingMs: null },
        ],
      },
      { t: 'lobbyState', ...lobby },
      {
        t: 'lobbyState',
        ...lobby,
        players: [
          { id: 1, nickname: 'Ace', cls: 'ar', secondary: 'pistol', color: 0, team: 'red' },
          { id: 2, nickname: 'Bo', cls: 'smg', secondary: 'revolver', color: 7, team: 'blue' },
        ],
        settings: { mode: 'tdm', map: 'drydock', scoreLimit: 40, timeLimitSec: 600 },
      },
      {
        t: 'scoreboard',
        scores: [
          { id: 1, kills: 7, deaths: 2, damage: 1450, pingMs: 38, team: 'red' },
          { id: 2, kills: 3, deaths: 7, damage: 800, pingMs: 20, team: 'blue' },
        ],
        teams: { red: 6, blue: 3 },
      },
      {
        t: 'matchEnd',
        winnerIds: [],
        stats: [],
        teams: { red: 40, blue: 40 },
        winnerTeam: null,
      },
      {
        t: 'matchStart',
        map: 'desert-outpost',
        settings: lobby.settings,
        startTick: 10,
        endsAtTick: 36190,
      },
      { t: 'event', kind: 'kill', killerId: 1, victimId: 2, weapon: 'melee', headshot: false },
      {
        t: 'event',
        kind: 'kill',
        killerId: 1,
        victimId: 2,
        weapon: 'flamethrower',
        headshot: false,
      },
      { t: 'event', kind: 'hitConfirm', targetId: 2, damage: 37.5, headshot: true, killed: false },
      { t: 'event', kind: 'damaged', fromDir: 1.2 },
      { t: 'event', kind: 'spawn', playerId: 3, pos: [1, 0, -2], yaw: 0.5 },
      { t: 'event', kind: 'playerJoined', playerId: 3, nickname: 'Bo' },
      { t: 'event', kind: 'playerLeft', playerId: 3, nickname: 'Bo' },
      { t: 'event', kind: 'hostChanged', hostId: 2 },
      {
        t: 'matchEnd',
        winnerIds: [1],
        stats: [
          {
            id: 1,
            nickname: 'Ace',
            kills: 20,
            deaths: 3,
            kd: 6.67,
            damageDealt: 4100,
            headshots: 9,
            shotsFired: 300,
            shotsHit: 150,
            accuracy: 0.5,
            left: false,
          },
        ],
      },
      {
        t: 'matchEnd',
        winnerIds: [1],
        teams: { red: 40, blue: 31 },
        winnerTeam: 'red',
        stats: [
          {
            id: 1,
            nickname: 'Ace',
            kills: 20,
            deaths: 3,
            kd: 6.67,
            damageDealt: 4100,
            headshots: 9,
            shotsFired: 300,
            shotsHit: 150,
            accuracy: 0.5,
            left: false,
            team: 'red',
          },
        ],
      },
    ];
    for (const m of msgs) expect(decodeServerMessage(encodeJson(m))).toEqual(m);
  });

  it('rejects unknown server message types', () => {
    expect(() => decodeServerMessage('{"t":"bogus"}')).toThrow(ProtocolError);
  });
});
