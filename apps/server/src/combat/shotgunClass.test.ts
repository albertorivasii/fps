// Super Shotgun as a class (s13): picked in the lobby, spawned with it, death drops and respawn.
import { beforeAll, describe, expect, it } from 'vitest';
import { PHASES, WEAPONS, heldWeapon, initPhysics, secToTicks } from '@game/shared';
import type { Snapshot } from '@game/shared';
import { Room } from '../room/room';
import { FakeConn } from '../room/testing';
import { FfaMode } from '../match/FfaMode';
import { Combat } from './index';

beforeAll(() => initPhysics());

describe('Super Shotgun class through the room', () => {
  it('is selectable in the lobby and spawns with 2 loaded + 10 spare shells in the primary slot', () => {
    const combat = new Combat({ onKill: (r, k) => r.match.recordKill(k) });
    const room = new Room({
      maxPlayers: 6,
      minPlayersToStart: 2,
      settings: { map: 'test-box', scoreLimit: 5, timeLimitSec: 180 },
      snapshotRate: 30,
      hooks: combat.hooks,
      combat,
      mode: new FfaMode(),
      random: () => 0,
    });
    const ca = new FakeConn();
    const a = room.addPlayer(ca, 'A')!;
    room.addPlayer(new FakeConn(), 'B');
    let t = 0;
    const run = (n: number) => {
      for (let i = 0; i < n; i++) room.runTick(t++);
    };
    run(1);
    room.onJson(a.id, { t: 'selectClass', cls: 'shotgun' });
    run(1);
    expect(a.state.cls).toBe('shotgun');
    const lobby = ca.sent.filter((m) => m.t === 'lobbyState').at(-1) as
      { players: { id: number; cls: string }[] } | undefined;
    expect(lobby?.players.find((p) => p.id === a.id)?.cls).toBe('shotgun');

    room.onJson(a.id, { t: 'startMatch' });
    run(secToTicks(PHASES.countdownSec) + 2);
    expect(room.phase).toBe('playing');
    expect(a.state.alive).toBe(true);
    expect(a.state.weapon.primary).toBe('shotgun');
    expect(heldWeapon(a.state)).toBe('shotgun');
    expect(a.state.weapon.primaryAmmo).toEqual({
      mag: WEAPONS.shotgun.magSize,
      reserve: WEAPONS.shotgun.magSize * WEAPONS.shotgun.spareMags,
    });
    expect(a.state.weapon.specialAmmo).toBeNull();
    run(2);
    const snap = ca.sent
      .filter((m): m is Snapshot & { t: 'snapshot' } => m.t === 'snapshot')
      .at(-1)!;
    const own = snap.players.find((p) => p.own)!;
    expect(own.cls).toBe('shotgun');
    expect(own.weapon).toBe('shotgun');
    expect(own.own).toMatchObject({ mag: 2, reserve: 10 });
    expect(own.own!.special).toBeUndefined();
  });
});
