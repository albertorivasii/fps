// Throwables end to end: fake clients in a real Room with Combat + FFA, inputs in, events and
// snapshots out (doc 08 "Throwables", protocol v11).
import { beforeAll, describe, expect, it } from 'vitest';
import { Button, GRENADE, KNIFE, PHASES, initPhysics, secToTicks } from '@game/shared';
import type { InputCmd, Snapshot } from '@game/shared';
import { Room } from '../room/room';
import type { RoomPlayer } from '../room/registry';
import { FakeConn } from '../room/testing';
import { FfaMode } from '../match/FfaMode';
import { Combat } from './index';

beforeAll(() => initPhysics());

function setup() {
  const mode = new FfaMode();
  const combat = new Combat({ onKill: (r, k) => r.match.recordKill(k) });
  const room = new Room({
    maxPlayers: 6,
    minPlayersToStart: 2,
    settings: { map: 'test-box', scoreLimit: 5, timeLimitSec: 180 },
    snapshotRate: 30,
    hooks: combat.hooks,
    combat,
    mode,
    random: () => 0,
  });
  const ca = new FakeConn();
  const cb = new FakeConn();
  const a = room.addPlayer(ca, 'A')!;
  const b = room.addPlayer(cb, 'B')!;
  let t = 0;
  const run = (n: number) => {
    for (let i = 0; i < n; i++) room.runTick(t++);
  };
  run(1);
  room.onJson(a.id, { t: 'startMatch' });
  run(secToTicks(PHASES.countdownSec) + 2);
  expect(room.phase).toBe('playing');
  const place = (p: RoomPlayer, x: number, z: number, yaw: number) => {
    p.state.pos = { x, y: 0, z };
    p.state.vel = { x: 0, y: 0, z: 0 };
    p.state.yaw = yaw;
    p.state.spawnProtectedUntilTick = 0;
  };
  let seq = 0;
  const press = (p: RoomPlayer, buttons: number, yaw: number, pitch = 0) => {
    const cmd: InputCmd = {
      seq: ++seq,
      renderTick: t,
      buttons,
      yaw,
      pitch,
      moveX: 0,
      moveZ: 0,
    };
    room.onInput(p.id, [cmd]);
  };
  const snaps = (c: FakeConn) =>
    c.sent.filter((m): m is Snapshot & { t: 'snapshot' } => m.t === 'snapshot');
  return { room, mode, combat, a, b, ca, cb, run, place, press, snaps, tick: () => t };
}

describe('throwables in a match', () => {
  it('a thrown grenade sticks to the target and kills them; snapshots carry it and the counts', () => {
    const { room, mode, a, b, ca, cb, run, place, press, snaps } = setup();
    place(a, 0, 10, 0);
    place(b, 0, 5, Math.PI);
    run(2);
    expect(
      snaps(ca)
        .at(-1)!
        .players.find((p) => p.own)!.own!.grenades,
    ).toBe(GRENADE.perLife);
    press(a, Button.ThrowGrenade, 0);
    run(1);
    expect(a.state.weapon.grenades).toBe(0);
    ca.clear();
    cb.clear();

    // Flight (~0.3 s) + fuse (1.6 s).
    run(secToTicks(0.4));
    const stuck = snaps(cb)
      .flatMap((s) => s.projectiles ?? [])
      .filter((p) => p.stuckTo === b.id);
    expect(stuck.length).toBeGreaterThan(0);
    expect(stuck[0]).toMatchObject({ kind: 'grenade', ownerId: a.id, stuck: true, ended: false });
    expect(b.state.alive).toBe(true);
    // A's own count reached the client.
    expect(
      snaps(ca)
        .at(-1)!
        .players.find((p) => p.own)!.own!.grenades,
    ).toBe(0);

    run(secToTicks(GRENADE.fuseSec));
    expect(b.state.alive).toBe(false);
    const kills = cb.events('kill');
    expect(kills).toHaveLength(1);
    expect(kills[0]).toMatchObject({ killerId: a.id, victimId: b.id, weapon: 'grenade' });
    expect(ca.events('hitConfirm')[0]).toMatchObject({ targetId: b.id, killed: true });
    // The explosion went out once with the ended flag, to both players.
    for (const c of [ca, cb]) {
      const ended = snaps(c)
        .flatMap((s) => s.projectiles ?? [])
        .filter((p) => p.ended);
      expect(ended).toHaveLength(1);
      expect(ended[0]!.kind).toBe('grenade');
    }
    expect(snaps(ca).at(-1)!.projectiles).toBeUndefined();
    const stats = mode.getStats(room.match.ctx());
    expect(stats.find((s) => s.id === a.id)).toMatchObject({ kills: 1, deaths: 0 });
    expect(stats.find((s) => s.id === b.id)).toMatchObject({ kills: 0, deaths: 1 });
  });

  it('a throwing knife kills a full-HP player in one hit', () => {
    const { a, b, ca, cb, run, place, press } = setup();
    place(a, 0, 10, 0);
    place(b, 0, 4, Math.PI);
    run(2);
    press(a, Button.ThrowKnife, 0);
    run(20);
    expect(b.state.alive).toBe(false);
    expect(cb.events('kill')[0]).toMatchObject({ killerId: a.id, victimId: b.id, weapon: 'knife' });
    expect(ca.events('hitConfirm')[0]).toMatchObject({ targetId: b.id, killed: true });
    expect(a.state.weapon.knives).toBe(KNIFE.perLife - 1);
  });

  it('your own grenade at your feet kills you: a death, no kill, no hit marker', () => {
    const { room, mode, a, b, ca, run, place, press } = setup();
    place(a, 0, 10, 0);
    place(b, 15, -15, 0);
    run(2);
    press(a, Button.ThrowGrenade, 0, -Math.PI / 2 + 0.01);
    run(secToTicks(GRENADE.fuseSec + 0.3));
    expect(a.state.alive).toBe(false);
    expect(b.state.alive).toBe(true);
    expect(ca.events('kill')[0]).toMatchObject({
      killerId: a.id,
      victimId: a.id,
      weapon: 'grenade',
    });
    expect(ca.events('hitConfirm')).toHaveLength(0);
    const stats = mode.getStats(room.match.ctx());
    expect(stats.find((s) => s.id === a.id)).toMatchObject({ kills: 0, deaths: 1 });
  });

  it('counts are reset on respawn', () => {
    const { a, b, run, place, press } = setup();
    place(a, 0, 10, 0);
    place(b, 0, 4, Math.PI);
    run(2);
    press(a, Button.ThrowKnife, 0);
    run(20);
    expect(b.state.alive).toBe(false);
    b.state.weapon.knives = 0;
    run(secToTicks(2) + 5);
    expect(b.state.alive).toBe(true);
    expect(b.state.weapon.knives).toBe(KNIFE.perLife);
    expect(b.state.weapon.grenades).toBe(GRENADE.perLife);
  });
});
