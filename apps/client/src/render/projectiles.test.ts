import type * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { GRENADE } from '@game/shared';
import type { SnapshotProjectile } from '@game/shared';
import {
  CameraShake,
  MAX_EXPLOSIONS,
  ProjectilesView,
  flashAt,
  shakeStrength,
} from './projectiles';

const proj = (id: number, over: Partial<SnapshotProjectile> = {}): SnapshotProjectile => ({
  id,
  kind: 'grenade',
  ownerId: 1,
  pos: { x: id, y: 1, z: 0 },
  yaw: 0,
  pitch: 0,
  stuck: false,
  stuckTo: null,
  ended: false,
  ...over,
});

describe('explosion flash and shake', () => {
  it('the flash grows and fades over GRENADE.flashSec', () => {
    const a = flashAt(0)!;
    const b = flashAt(GRENADE.flashSec / 2)!;
    expect(b.r).toBeGreaterThan(a.r);
    expect(b.opacity).toBeLessThan(a.opacity);
    expect(flashAt(GRENADE.flashSec)).toBeNull();
    expect(flashAt(-0.1)).toBeNull();
  });

  it('shakes the camera within GRENADE.shakeRangeM, harder when closer, and settles', () => {
    expect(shakeStrength(0)).toBe(1);
    expect(shakeStrength(GRENADE.shakeRangeM / 2)).toBeCloseTo(0.5);
    expect(shakeStrength(GRENADE.shakeRangeM + 1)).toBe(0);
    const s = new CameraShake();
    s.add(1);
    let peak = 0;
    for (let i = 0; i < 6; i++) peak = Math.max(peak, Math.abs(s.sample(1 / 60).x));
    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThanOrEqual(CameraShake.POS_M);
    for (let i = 0; i < 120; i++) s.sample(1 / 60);
    expect(s.active).toBe(false);
    expect(s.sample(1 / 60)).toEqual({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0 });
  });
});

describe('ProjectilesView', () => {
  it('keeps one mesh per live projectile, hides ended ones, and pools explosions', () => {
    const v = new ProjectilesView({ light: true });
    const flashes = MAX_EXPLOSIONS + 1; // the pooled flash spheres + the light
    v.sync([proj(1), proj(2, { kind: 'knife' }), proj(3, { ended: true })], 0);
    expect(v.group.children).toHaveLength(flashes + 2);
    v.sync([proj(2, { kind: 'knife', stuck: true })], 0.1);
    expect(v.group.children).toHaveLength(flashes + 1);
    for (let i = 0; i < MAX_EXPLOSIONS + 2; i++) v.explode({ x: 0, y: 0, z: 0 }, i * 0.01);
    v.update(0.05);
    expect(v.group.children.filter((c) => c.visible && c.type === 'Mesh').length).toBe(
      MAX_EXPLOSIONS + 1,
    );
    v.update(10);
    v.clear();
    expect(v.group.children).toHaveLength(flashes);
    v.dispose();
  });

  it('draws a rocket as a glowing body pointing along its flight, and drops it when it ends', () => {
    const v = new ProjectilesView({ light: false });
    const flashes = MAX_EXPLOSIONS;
    v.sync([proj(7, { kind: 'rocket', yaw: Math.PI / 2, pitch: 0.2 })], 0);
    expect(v.group.children).toHaveLength(flashes + 1);
    const m = v.group.children.at(-1) as THREE.Mesh;
    expect(m.children).toHaveLength(1); // the motor glow
    expect(m.rotation.y).toBeCloseTo(Math.PI / 2);
    expect(m.rotation.x).toBeCloseTo(0.2);
    // Its geometry points along -z (like the knife), so yaw/pitch aim it.
    m.geometry.computeBoundingBox();
    expect(m.geometry.boundingBox!.min.z).toBeLessThan(-0.15);
    v.sync([proj(7, { kind: 'rocket', ended: true })], 0.1);
    expect(v.group.children).toHaveLength(flashes);
    v.dispose();
  });
});
