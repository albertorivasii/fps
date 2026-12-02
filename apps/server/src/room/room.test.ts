import { beforeAll, describe, expect, it } from 'vitest';
import {
  Button,
  DISCONNECT_TIMEOUT_MS,
  createPlayerState,
  decodeServerMessage,
  initPhysics,
  spawnPlayer,
} from '@game/shared';
import type { InputCmd, ServerMessage } from '@game/shared';
import { PlayerRegistry } from './registry';
import type { PlayerConn } from './registry';
import { CLOSE_STALLED, CLOSE_TIMEOUT, Room } from './room';
import type { RoomOptions } from './room';
import { buildSnapshot } from './snapshot';

beforeAll(() => initPhysics());

class FakeConn implements PlayerConn {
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
}

const opts = (over: Partial<RoomOptions> = {}): RoomOptions => ({
  maxPlayers: 6,
  minPlayersToStart: 2,
  settings: { map: 'desert-outpost', scoreLimit: 20, timeLimitSec: 600 },
  snapshotRate: 30,
  ...over,
});

const cmd = (seq: number, over: Partial<InputCmd> = {}): InputCmd => ({
  seq,
  renderTick: 0,
  buttons: 0,
  yaw: 0.5,
  pitch: 0.1,
  moveX: 0,
  moveZ: 127,
  ...over,
});

describe('PlayerRegistry', () => {
  it('allocates ids 1..255 without immediate reuse', () => {
    const r = new PlayerRegistry();
    const a = r.allocateId()!;
    expect(a).toBe(1);
    r.add({ id: a } as never);
    const b = r.allocateId()!;
    r.add({ id: b } as never);
    r.remove(a);
    expect(r.allocateId()).toBe(3);
  });
});

describe('Room', () => {
  it('falls back to test-box when the requested map is not registered', () => {
    const room = new Room(
      opts({ settings: { map: 'no-such-map', scoreLimit: 20, timeLimitSec: 600 } }),
    );
    expect(room.map.id).toBe('test-box');
    expect(room.settings.map).toBe('no-such-map');
  });

  it('loads a registered map', () => {
    expect(new Room(opts()).map.id).toBe('desert-outpost');
  });

  it('welcomes a joiner, makes the first one host, and tells the others', () => {
    const room = new Room(opts());
    const a = new FakeConn();
    const b = new FakeConn();
    const pa = room.addPlayer(a, 'Ace')!;
    const pb = room.addPlayer(b, 'Bo')!;
    const welcome = b.of('welcome')[0]!;
    expect(welcome).toMatchObject({ playerId: pb.id, tickRate: 60, snapshotRate: 30 });
    expect(welcome.lobby.hostId).toBe(pa.id);
    expect(welcome.lobby.players.map((p) => p.nickname)).toEqual(['Ace', 'Bo']);
    expect(a.of('event')).toContainEqual({
      t: 'event',
      kind: 'playerJoined',
      playerId: pb.id,
      nickname: 'Bo',
    });
    expect(a.of('lobbyState').at(-1)?.players).toHaveLength(2);
  });

  it('transfers host to the longest-connected player on leave', () => {
    const room = new Room(opts());
    const conns = [new FakeConn(), new FakeConn(), new FakeConn()];
    const [p1, p2, p3] = conns.map((c, i) => room.addPlayer(c, `P${i}`)!);
    room.removePlayer(p1!.id);
    expect(room.hostId).toBe(p2!.id);
    expect(conns[2]!.of('event')).toContainEqual({
      t: 'event',
      kind: 'hostChanged',
      hostId: p2!.id,
    });
    expect(conns[0]!.closed).not.toBeNull();
    room.removePlayer(p1!.id); // idempotent
    room.removePlayer(p2!.id);
    room.removePlayer(p3!.id);
    expect(room.hostId).toBeNull();
  });

  it('selectClass updates the lobby', () => {
    const room = new Room(opts());
    const c = new FakeConn();
    const p = room.addPlayer(c, 'Ace')!;
    room.onJson(p.id, { t: 'selectClass', cls: 'sniper' });
    expect(c.of('lobbyState').at(-1)?.players[0]?.cls).toBe('sniper');
  });

  it('consumes at most 2 inputs per tick and acks them in snapshots at 30 Hz', () => {
    const room = new Room(opts());
    const c = new FakeConn();
    const p = room.addPlayer(c, 'Ace')!;
    room.onInput(p.id, [cmd(1), cmd(2), cmd(3)]);
    room.onInput(p.id, [cmd(3), cmd(4), cmd(5)]);
    room.runTick(0);
    expect(p.inputs.lastProcessedSeq).toBe(2);
    room.runTick(1);
    room.runTick(2);
    expect(p.inputs.lastProcessedSeq).toBe(5);
    const snaps = c.of('snapshot');
    expect(snaps.map((s) => s.tick)).toEqual([0, 2]); // every 2nd tick
    expect(snaps[1]!.lastProcessedSeq).toBe(5);
    // Not spawned yet: look angles still follow input.
    expect(snaps[1]!.players[0]).toMatchObject({ id: p.id, alive: false });
    expect(snaps[1]!.players[0]!.yaw).toBeCloseTo(0.5);
  });

  it('puts own extras only on the receiver entry', () => {
    const room = new Room(opts());
    const a = new FakeConn();
    const b = new FakeConn();
    const pa = room.addPlayer(a, 'A')!;
    const pb = room.addPlayer(b, 'B')!;
    room.runTick(0);
    const sa = a.of('snapshot')[0]!;
    expect(sa.players.find((p) => p.id === pa.id)?.own).toBeDefined();
    expect(sa.players.find((p) => p.id === pb.id)?.own).toBeUndefined();
  });

  it('runs the sim for living players; stepPlayer has set prevButtons before onWeaponStep', () => {
    const seen: number[] = [];
    const room = new Room(
      opts({ hooks: { onWeaponStep: (_r, pl) => seen.push(pl.state.prevButtons) } }),
    );
    const p = room.addPlayer(new FakeConn(), 'A')!;
    spawnPlayer(p.state, { x: 0, y: 0, z: 0 }, 0, 0);
    room.onInput(p.id, [cmd(1, { buttons: Button.Fire }), cmd(2, { buttons: Button.Jump })]);
    room.runTick(1);
    expect(seen).toEqual([Button.Fire, Button.Jump]);
    expect(p.state.prevButtons).toBe(Button.Jump);
  });

  it('disconnects after 10 s of silence', () => {
    let now = 0;
    const room = new Room(opts({ now: () => now }));
    const quiet = new FakeConn();
    const chatty = new FakeConn();
    room.addPlayer(quiet, 'Q');
    const pc = room.addPlayer(chatty, 'C')!;
    now = DISCONNECT_TIMEOUT_MS + 1;
    room.touch(pc.id);
    room.runTick(60);
    expect(quiet.closed?.code).toBe(CLOSE_TIMEOUT);
    expect(chatty.closed).toBeNull();
    expect(room.players.size).toBe(1);
  });

  it('skips snapshots under backpressure and drops stalled clients', () => {
    const room = new Room(opts());
    const slow = new FakeConn();
    const dead = new FakeConn();
    room.addPlayer(slow, 'S');
    room.addPlayer(dead, 'D');
    slow.bufferedAmount = 100 * 1024;
    dead.bufferedAmount = 2 * 1024 * 1024;
    room.runTick(0);
    expect(slow.of('snapshot')).toHaveLength(0);
    expect(slow.closed).toBeNull();
    expect(dead.closed?.code).toBe(CLOSE_STALLED);
  });
});

describe('buildSnapshot', () => {
  it('maps state flags', () => {
    const s = createPlayerState(3, 'smg');
    spawnPlayer(s, { x: 1, y: 2, z: 3 }, 1, 60);
    s.stance = 'crouch';
    s.weapon.active = 'pistol';
    s.weapon.reloadEndTick = 99;
    const snap = buildSnapshot(10, 3, 7, [s], []);
    expect(snap.lastProcessedSeq).toBe(7);
    expect(snap.players[0]).toMatchObject({
      id: 3,
      alive: true,
      crouching: true,
      reloading: true,
      spawnProtected: true,
      weapon: 'pistol',
      cls: 'smg',
      own: { health: 100, shield: 100 },
    });
    expect(buildSnapshot(60, 3, 0, [s], []).players[0]!.spawnProtected).toBe(false);
  });
});
