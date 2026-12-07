// Track D wired to track E the way createGameServer does it: a full lobby -> kill -> respawn -> stats run.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  Button,
  PHASES,
  RESPAWN,
  TOTAL_HP,
  decodeServerMessage,
  initPhysics,
  secToTicks,
} from '@game/shared';
import type { ServerMessage } from '@game/shared';
import { Room } from '../room/room';
import type { PlayerConn, RoomPlayer } from '../room/registry';
import { FfaMode } from '../match/FfaMode';
import { Combat } from './index';

beforeAll(() => initPhysics());

class FakeConn implements PlayerConn {
  sent: ServerMessage[] = [];
  bufferedAmount = 0;
  send(d: string | Uint8Array) {
    this.sent.push(decodeServerMessage(d));
  }
  close() {}
  events(kind: string) {
    return this.sent.filter((m) => m.t === 'event' && (m as { kind?: string }).kind === kind);
  }
}

describe('combat + match flow', () => {
  it('a sniper kill scores, the victim respawns after 2 s, and results carry combat stats', () => {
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
    room.onJson(a.id, { t: 'selectClass', cls: 'sniper' });
    let t = 0;
    const run = (n: number) => {
      for (let i = 0; i < n; i++) room.runTick(t++);
    };
    run(1);
    room.onJson(a.id, { t: 'startMatch' });
    run(secToTicks(PHASES.countdownSec) + 2);
    expect(room.phase).toBe('playing');
    expect(a.state.alive && b.state.alive).toBe(true);
    // Spawns are far apart and out of each other's sight on test-box.
    expect(
      Math.hypot(a.state.pos.x - b.state.pos.x, a.state.pos.z - b.state.pos.z),
    ).toBeGreaterThan(10);

    // Line them up 10 m apart in the open, protection over, and fire one scoped body shot.
    const place = (p: RoomPlayer, z: number, yaw: number) => {
      p.state.pos = { x: 0, y: 0, z };
      p.state.vel = { x: 0, y: 0, z: 0 };
      p.state.yaw = yaw;
      p.state.spawnProtectedUntilTick = 0;
    };
    place(a, 10, 0);
    place(b, 0, Math.PI);
    a.state.weapon.adsT = 1;
    run(2);
    room.onInput(a.id, [
      {
        seq: 1,
        renderTick: t,
        buttons: Button.Fire | Button.Ads,
        yaw: 0,
        pitch: Math.atan2(1.3 - 1.65, 10),
        moveX: 0,
        moveZ: 0,
      },
    ]);
    run(1);

    expect(b.state.alive).toBe(false);
    expect(cb.events('kill')).toHaveLength(1);
    expect(ca.events('hitConfirm')).toHaveLength(1);
    expect(room.match.respawnTick(b.id)).toBe(t - 1 + secToTicks(RESPAWN.delaySec));

    run(secToTicks(RESPAWN.delaySec) + 1);
    expect(b.state.alive).toBe(true);
    expect(cb.events('spawn').length).toBeGreaterThanOrEqual(2); // match start + respawn
    expect(combat.drops()).toHaveLength(1);

    // v5 remote tracers: the victim's snapshots carry A's shot (direction + player hit distance),
    // the shooter's own snapshots never do (it predicts its own tracers).
    const shotsIn = (c: FakeConn) =>
      c.sent.flatMap((m) => (m.t === 'snapshot' ? (m.shots ?? []) : []));
    const seen = shotsIn(cb);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ shooterId: a.id, weapon: 'sniper' });
    expect(seen[0]!.yaw).toBeCloseTo(0, 2);
    expect(seen[0]!.pitch).toBeCloseTo(Math.atan2(1.3 - 1.65, 10), 2);
    expect(seen[0]!.hitDist).toBeGreaterThan(9);
    expect(seen[0]!.hitDist).toBeLessThan(10.5);
    expect(shotsIn(ca)).toHaveLength(0);

    const stats = mode.getStats(room.match.ctx());
    const sa = stats.find((s) => s.id === a.id)!;
    const sb = stats.find((s) => s.id === b.id)!;
    expect(sa).toMatchObject({
      kills: 1,
      deaths: 0,
      damageDealt: TOTAL_HP,
      shotsFired: 1,
      shotsHit: 1,
      accuracy: 1,
    });
    expect(sb).toMatchObject({ kills: 0, deaths: 1 });
  });
});
