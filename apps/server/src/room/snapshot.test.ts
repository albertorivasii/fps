import { describe, expect, it } from 'vitest';
import { createPlayerState, decodeSnapshot, encodeSnapshot, viewDir } from '@game/shared';
import { buildSnapshot, toSnapshotShot } from './snapshot';

describe('snapshot shots (v5)', () => {
  it('turns a shot direction back into the yaw/pitch viewDir was built from', () => {
    for (const [yaw, pitch] of [
      [0, 0],
      [1.2, -0.4],
      [-2.9, 1.3],
      [3.1, -1.5],
    ] as const) {
      const s = toSnapshotShot(3, { weapon: 'ar', dir: viewDir(yaw, pitch) }, null);
      expect(s.yaw).toBeCloseTo(yaw, 9);
      expect(s.pitch).toBeCloseTo(pitch, 9);
      // And through the wire (i16 angles: ~1e-4 rad).
      const wire = decodeSnapshot(
        encodeSnapshot({ tick: 1, lastProcessedSeq: 0, players: [], drops: [], shots: [s] }),
      ).shots![0]!;
      const a = viewDir(wire.yaw, wire.pitch);
      const b = viewDir(yaw, pitch);
      expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(5e-4);
    }
  });

  it("gives each receiver everyone's shots but its own", () => {
    const states = [createPlayerState(1, 'ar'), createPlayerState(2, 'smg')];
    const shots = [
      toSnapshotShot(1, { weapon: 'ar', dir: viewDir(0, 0) }, 12),
      toSnapshotShot(2, { weapon: 'smg', dir: viewDir(1, 0) }, null),
    ];
    expect(buildSnapshot(10, 1, 0, states, [], shots).shots?.map((s) => s.shooterId)).toEqual([2]);
    expect(buildSnapshot(10, 2, 0, states, [], shots).shots?.map((s) => s.shooterId)).toEqual([1]);
    expect(buildSnapshot(10, 3, 0, states, [], []).shots).toBeUndefined();
  });
});

describe('jetpack (v15)', () => {
  it('sends the jetting bit for everyone and the fuel state on the own entry only', () => {
    const me = createPlayerState(1, 'ar');
    const other = createPlayerState(2, 'smg');
    for (const s of [me, other]) s.alive = true;
    me.jetFuel = 20;
    me.jetTicks = 5;
    me.jetDelayTicks = 24;
    other.jetTicks = 3;
    const snap = decodeSnapshot(encodeSnapshot(buildSnapshot(10, 1, 0, [me, other], [])));
    const [a, b] = snap.players;
    expect(a!.jetting).toBe(true);
    expect(a!.own).toMatchObject({ jetFuel: 20, jetTicks: 5, jetDelayTicks: 24 });
    expect(b!.jetting).toBe(true);
    expect(b!.own).toBeUndefined();
    other.jetTicks = 0;
    expect(buildSnapshot(10, 1, 0, [other], []).players[0]!.jetting).toBeUndefined();
  });
});
