import { describe, expect, it } from 'vitest';
import { VOICE } from '../config/voice';
import {
  BinaryMsgType,
  Button,
  MAX_CLIENT_JSON_CHARS,
  MAX_CLIENT_VOICE_JSON_CHARS,
  INPUT_ENTRY_BYTES,
  PROTOCOL_VERSION,
  ProtocolError,
  SNAPSHOT_DROP_BYTES,
  SNAPSHOT_HEADER_BYTES,
  SNAPSHOT_OWN_EXTRA_BYTES,
  SNAPSHOT_PLAYER_BYTES,
  SNAPSHOT_SHOT_BYTES,
  decodeClientMessage,
  decodeInput,
  decodeServerMessage,
  decodeSnapshot,
  encodeInput,
  encodeJson,
  encodePing,
  encodePong,
  encodeSnapshot,
} from './index';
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
  it('is 7 (v7: player colors + voice chat signaling)', () => expect(PROTOCOL_VERSION).toBe(7));
});

describe('Input', () => {
  it('round-trips a batch of the last 3 inputs, oldest first', () => {
    const batch = [input(41), input(42, { buttons: 0, moveX: 0 }), input(43, { moveZ: -64 })];
    const bytes = encodeInput(batch);
    expect(bytes[0]).toBe(BinaryMsgType.Input);
    expect(bytes.byteLength).toBe(2 + 3 * INPUT_ENTRY_BYTES);
    expect(decodeInput(bytes)).toEqual(batch);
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
        own: { health: 73, shield: 0, mag: 11, reserve: 36, pistolMag: 12, pistolReserve: 300 },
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
        1, // v6 pickup bits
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
          own: { ...snap.players[0]!.own!, special: { mag: 2, reserve: 2 } },
        },
        { ...snap.players[1]!, weapon: 'shotgun' },
      ],
      drops: [...snap.drops, { id: 7, cls: 'shotgun', pos: { x: 1, y: 0, z: f(2.5) } }],
      shots: [{ shooterId: 4, weapon: 'shotgun', yaw: 0, pitch: 0, hitDist: null }],
      pickups: 0b101,
    };
    const bytes = encodeSnapshot(s);
    expect(decodeSnapshot(bytes)).toEqual(s);
    // Same size as without a special gun: the two special bytes and the pickup byte are always sent.
    expect(bytes.byteLength).toBe(
      encodeSnapshot(snap).byteLength + SNAPSHOT_DROP_BYTES + SNAPSHOT_SHOT_BYTES,
    );
    expect(bytes[bytes.byteLength - 1]).toBe(0b101);
  });

  it('tells "no special gun" from an empty one, and "no pickups present" decodes as absent', () => {
    const own = snap.players[0]!.own!;
    const withEmpty: Snapshot = {
      ...snap,
      players: [{ ...snap.players[0]!, own: { ...own, special: { mag: 0, reserve: 0 } } }],
    };
    expect(decodeSnapshot(encodeSnapshot(withEmpty)).players[0]!.own!.special).toEqual({
      mag: 0,
      reserve: 0,
    });
    const none = decodeSnapshot(encodeSnapshot(snap));
    expect(none.players[0]!.own!.special).toBeUndefined();
    expect('special' in none.players[0]!.own!).toBe(false);
    expect(none.pickups).toBeUndefined();
    expect(decodeSnapshot(encodeSnapshot({ ...snap, pickups: 0 })).pickups).toBeUndefined();
    expect(decodeSnapshot(encodeSnapshot({ ...snap, pickups: 0xff })).pickups).toBe(0xff);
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
    expect(encodeSnapshot(six).byteLength).toBeLessThan(450);
  });

  it('rejects bad class/weapon indexes', () => {
    const bytes = encodeSnapshot(snap);
    const bad = bytes.slice();
    // weapon byte of the first (own) player: header + id + flags + 6 f64 + yaw/pitch f32
    bad[SNAPSHOT_HEADER_BYTES + 2 + 48 + 8] = 99;
    expect(() => decodeSnapshot(bad)).toThrow(ProtocolError);
  });
});

describe('JSON messages', () => {
  it('round-trips client messages', () => {
    const msgs = [
      { t: 'join', protocolVersion: PROTOCOL_VERSION, nickname: 'Ace_1', inviteCode: 'abc' },
      { t: 'selectClass', cls: 'sniper' },
      { t: 'selectColor', color: 0 },
      { t: 'selectColor', color: 7 },
      { t: 'updateSettings', map: 'desert-outpost', scoreLimit: 25, timeLimitSec: 600 },
      { t: 'startMatch' },
      { t: 'kick', playerId: 3 },
      { t: 'voiceSignal', to: 2, data: { kind: 'hello' } },
      { t: 'voiceSignal', to: 2, data: { kind: 'bye' } },
      {
        t: 'voiceSignal',
        to: 9,
        data: { kind: 'offer', sid: 7, sdp: 'v=0\r\no=- 1 2 IN IP4 0.0.0.0' },
      },
      { t: 'voiceSignal', to: 9, data: { kind: 'answer', sid: 4294967295, sdp: 'v=0' } },
      {
        t: 'voiceSignal',
        to: 1,
        data: {
          kind: 'ice',
          sid: 7,
          candidate: 'candidate:1 1 udp 2122260223 192.168.1.2 54321 typ host',
          sdpMid: '0',
          sdpMLineIndex: 0,
        },
      },
      {
        t: 'voiceSignal',
        to: 1,
        data: { kind: 'ice', sid: 7, candidate: '', sdpMid: null, sdpMLineIndex: null },
      },
    ] as const;
    for (const m of msgs) expect(decodeClientMessage(encodeJson(m))).toEqual(m);
  });

  it('voiceSignal (v7): accepts a large SDP, strips unknown fields, ignores a client-sent from', () => {
    const sdp = 'a'.repeat(VOICE.maxSdpChars);
    const text = JSON.stringify({
      t: 'voiceSignal',
      to: 3,
      from: 99,
      data: { kind: 'offer', sid: 1, sdp, evil: true },
    });
    expect(text.length).toBeGreaterThan(MAX_CLIENT_JSON_CHARS);
    expect(text.length).toBeLessThanOrEqual(MAX_CLIENT_VOICE_JSON_CHARS);
    expect(decodeClientMessage(text)).toEqual({
      t: 'voiceSignal',
      to: 3,
      data: { kind: 'offer', sid: 1, sdp },
    });
  });

  it('voiceSignal (v7): rejects bad shapes and oversized payloads', () => {
    const sig = (to: unknown, data: unknown) => JSON.stringify({ t: 'voiceSignal', to, data });
    for (const bad of [
      sig(256, { kind: 'hello' }),
      sig(-1, { kind: 'hello' }),
      sig('2', { kind: 'hello' }),
      sig(2, null),
      sig(2, 'hello'),
      sig(2, { kind: 'shout' }),
      sig(2, { kind: 'offer', sdp: 'v=0' }),
      sig(2, { kind: 'offer', sid: -1, sdp: 'v=0' }),
      sig(2, { kind: 'offer', sid: 1.5, sdp: 'v=0' }),
      sig(2, { kind: 'answer', sid: 1, sdp: 42 }),
      sig(2, { kind: 'offer', sid: 1, sdp: 'a'.repeat(VOICE.maxSdpChars + 1) }),
      sig(2, { kind: 'ice', sid: 1, candidate: 'c', sdpMid: 0, sdpMLineIndex: 0 }),
      sig(2, { kind: 'ice', sid: 1, candidate: 'c', sdpMid: '0', sdpMLineIndex: 'x' }),
      sig(2, {
        kind: 'ice',
        sid: 1,
        candidate: 'c'.repeat(VOICE.maxCandidateChars + 1),
        sdpMid: null,
        sdpMLineIndex: null,
      }),
      sig(2, { kind: 'hello', pad: 'x'.repeat(MAX_CLIENT_VOICE_JSON_CHARS) }),
    ]) {
      expect(() => decodeClientMessage(bad), bad.slice(0, 60)).toThrow(ProtocolError);
    }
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
      '{"t":"selectColor"}',
      '{"t":"selectColor","color":"2"}',
      '{"t":"selectColor","color":-1}',
      '{"t":"selectColor","color":2.5}',
      '{"t":"selectColor","color":256}',
      '{"t":"join","nickname":"a"}',
      '{"t":"updateSettings","map":"x","scoreLimit":"20","timeLimitSec":600}',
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
        { id: 1, nickname: 'Ace', cls: 'ar', color: 0 },
        { id: 2, nickname: 'Bo', cls: 'smg', color: 7 },
      ],
      settings: { map: 'desert-outpost', scoreLimit: 20, timeLimitSec: 600 },
    };
    const msgs: ServerJsonMessage[] = [
      { t: 'welcome', playerId: 1, tickRate: 60, snapshotRate: 30, serverTick: 5, lobby },
      {
        t: 'welcome',
        playerId: 1,
        tickRate: 60,
        snapshotRate: 30,
        serverTick: 5,
        lobby,
        iceServers: [
          { urls: 'stun:stun.example.com:3478' },
          { urls: ['turn:turn.example.com:3478'], username: 'u', credential: 'p' },
        ],
      },
      { t: 'voiceSignal', from: 4, data: { kind: 'answer', sid: 2, sdp: 'v=0' } },
      { t: 'joinRejected', reason: 'full' },
      { t: 'kicked' },
      {
        t: 'scoreboard',
        scores: [
          { id: 1, kills: 7, deaths: 2, damage: 1450, pingMs: 38 },
          { id: 4, kills: 0, deaths: 0, damage: 0, pingMs: null },
        ],
      },
      { t: 'lobbyState', ...lobby },
      {
        t: 'matchStart',
        map: 'desert-outpost',
        settings: lobby.settings,
        startTick: 10,
        endsAtTick: 36190,
      },
      { t: 'event', kind: 'kill', killerId: 1, victimId: 2, weapon: 'melee', headshot: false },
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
    ];
    for (const m of msgs) expect(decodeServerMessage(encodeJson(m))).toEqual(m);
  });

  it('rejects unknown server message types', () => {
    expect(() => decodeServerMessage('{"t":"bogus"}')).toThrow(ProtocolError);
  });
});
