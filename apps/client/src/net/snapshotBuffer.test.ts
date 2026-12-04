import { describe, expect, it } from 'vitest';
import type { Snapshot, SnapshotPlayer } from '@game/shared';
import { SnapshotBuffer, lerpAngle } from './snapshotBuffer';

const player = (id: number, x: number, yaw = 0): SnapshotPlayer => ({
  id,
  alive: true,
  crouching: false,
  sprinting: false,
  ads: false,
  reloading: false,
  onLadder: false,
  spawnProtected: false,
  pos: { x, y: 0, z: 0 },
  vel: { x: 3, y: 0, z: 0 },
  yaw,
  pitch: 0,
  weapon: 'ar',
  cls: 'ar',
});
const snap = (tick: number, players: SnapshotPlayer[]): Snapshot => ({
  tick,
  lastProcessedSeq: 0,
  players,
  drops: [{ id: 1, cls: 'smg', pos: { x: tick, y: 0, z: 0 } }],
});

describe('SnapshotBuffer', () => {
  it('interpolates between the snapshots around the render tick', () => {
    const b = new SnapshotBuffer();
    b.push(snap(100, [player(1, 0)]));
    b.push(snap(102, [player(1, 1)]));
    b.push(snap(104, [player(1, 2)]));
    const f = b.sample(103)!;
    expect(f.players[0]!.pos.x).toBeCloseTo(1.5);
    expect(f.drops[0]!.pos.x).toBeCloseTo(103);
    expect(f.extrapolated).toBe(false);
  });

  it('carries map pickup presence from the snapshot at or before the render tick', () => {
    const b = new SnapshotBuffer();
    b.push({ ...snap(100, [player(1, 0)]), pickups: 1 });
    b.push(snap(102, [player(1, 1)])); // taken: the field is omitted when no pickup is present
    expect(b.sample(100)!.pickups).toBe(1);
    expect(b.sample(101)!.pickups).toBe(1);
    expect(b.sample(102)!.pickups).toBe(0);
    expect(b.sample(110)!.pickups).toBe(0);
  });

  it('ignores old and duplicate snapshots', () => {
    const b = new SnapshotBuffer();
    expect(b.push(snap(10, []))).toBe(true);
    expect(b.push(snap(10, []))).toBe(false);
    expect(b.push(snap(8, []))).toBe(false);
    expect(b.size).toBe(1);
  });

  it('clamps before the buffer and extrapolates a little past it', () => {
    const b = new SnapshotBuffer();
    b.push(snap(100, [player(1, 0)]));
    b.push(snap(102, [player(1, 1)]));
    expect(b.sample(50)!.players[0]!.pos.x).toBe(0);
    const late = b.sample(105)!; // 3 ticks past, vel 3 m/s
    expect(late.extrapolated).toBe(true);
    expect(late.players[0]!.pos.x).toBeCloseTo(1 + 3 * (3 / 60));
    const veryLate = b.sample(200)!; // capped at 6 ticks
    expect(veryLate.players[0]!.pos.x).toBeCloseTo(1 + 3 * (6 / 60));
  });

  it('snaps on teleports (respawns) instead of sliding', () => {
    const b = new SnapshotBuffer();
    b.push(snap(100, [player(1, 0)]));
    b.push(snap(102, [player(1, 30)]));
    expect(b.sample(101)!.players[0]!.pos.x).toBe(30);
  });

  it('adds new players and drops ones that left', () => {
    const b = new SnapshotBuffer();
    b.push(snap(100, [player(1, 0), player(2, 0)]));
    b.push(snap(102, [player(1, 1), player(3, 5)]));
    expect(b.sample(101)!.players.map((p) => p.id)).toEqual([1, 3]);
  });

  it('interpolates yaw the short way around', () => {
    expect(Math.abs(lerpAngle(3.0, -3.0, 0.5))).toBeCloseTo(Math.PI, 1);
    const b = new SnapshotBuffer();
    b.push(snap(100, [player(1, 0, 3.0)]));
    b.push(snap(102, [player(1, 0, -3.0)]));
    expect(Math.abs(Math.abs(b.sample(101)!.players[0]!.yaw) - Math.PI)).toBeLessThan(0.2);
  });
});
