import { describe, expect, it } from 'vitest';
import type { Snapshot, SnapshotProjectile } from '@game/shared';
import { ProjectileCues } from './projectileCues';
import { SnapshotBuffer } from './snapshotBuffer';

const proj = (
  id: number,
  x: number,
  over: Partial<SnapshotProjectile> = {},
): SnapshotProjectile => ({
  id,
  kind: 'grenade',
  ownerId: 1,
  pos: { x, y: 1, z: 0 },
  yaw: 0,
  pitch: 0,
  stuck: false,
  stuckTo: null,
  ended: false,
  ...over,
});
const snap = (tick: number, projectiles: SnapshotProjectile[]): Snapshot => ({
  tick,
  lastProcessedSeq: 0,
  players: [],
  drops: [],
  ...(projectiles.length > 0 ? { projectiles } : {}),
});

describe('ProjectileCues', () => {
  it('reports a throw, then sticking, then the explosion, each once, when the view reaches it', () => {
    const c = new ProjectileCues();
    c.push(snap(100, [proj(7, 0)]));
    c.push(snap(102, [proj(7, 1)]));
    c.push(snap(104, [proj(7, 2, { stuck: true })]));
    c.push(snap(106, [proj(7, 2, { stuck: true })]));
    c.push(snap(200, [proj(7, 2, { stuck: true, ended: true })]));
    c.push(snap(202, []));
    expect(c.take(99)).toEqual([]);
    expect(c.take(103).map((q) => q.type)).toEqual(['thrown']);
    expect(c.take(150).map((q) => [q.type, q.tick])).toEqual([['stuck', 104]]);
    const end = c.take(200);
    expect(end.map((q) => q.type)).toEqual(['ended']);
    expect(end[0]!.p.pos.x).toBe(2);
    expect(c.take(1000)).toEqual([]);
  });

  it('a knife that hits a player on its first snapshot gives a throw and an end', () => {
    const c = new ProjectileCues();
    c.push(snap(10, [proj(3, 0, { kind: 'knife', ended: true })]));
    expect(c.take(10).map((q) => q.type)).toEqual(['thrown', 'ended']);
  });

  it('drops cues far behind the view instead of playing them all at once', () => {
    const c = new ProjectileCues();
    c.push(snap(10, [proj(1, 0)]));
    expect(c.take(500)).toEqual([]);
  });

  it('forgets projectiles that vanished, so a reused id is a new throw', () => {
    const c = new ProjectileCues();
    c.push(snap(10, [proj(1, 0, { stuck: true })]));
    c.push(snap(12, []));
    c.push(snap(14, [proj(1, 5)]));
    expect(c.take(14).map((q) => q.type)).toEqual(['thrown', 'stuck', 'thrown']);
  });
});

describe('SnapshotBuffer projectiles', () => {
  it('interpolates projectile positions by id and shows sticking from the snapshot midpoint', () => {
    const b = new SnapshotBuffer();
    b.push(snap(100, [proj(1, 0), proj(2, 10, { kind: 'knife' })]));
    b.push(snap(102, [proj(1, 2, { stuck: true }), proj(3, 5)]));
    const early = b.sample(100.5)!;
    expect(early.projectiles.map((p) => p.id)).toEqual([1, 3]);
    expect(early.projectiles[0]!.pos.x).toBeCloseTo(0.5);
    expect(early.projectiles[0]!.stuck).toBe(false);
    expect(early.projectiles[1]!.pos.x).toBe(5); // new: as sent
    expect(b.sample(101.5)!.projectiles[0]!.stuck).toBe(true);
    expect(b.sample(110)!.projectiles).toHaveLength(2); // late: held at the newest
  });
});
