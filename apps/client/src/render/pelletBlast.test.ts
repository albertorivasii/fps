import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { WEAPONS, pelletDirections } from '@game/shared';
import {
  BLAST_TRACER_MS,
  MAX_BLASTS,
  MAX_BLAST_PELLETS,
  PUFF_MS,
  PelletBlasts,
  farHalfWidth,
  writeStreak,
} from './pelletBlast';
import type { PelletEnd } from './pelletBlast';

const PELLETS = WEAPONS.shotgun.pellets;

/** A blast from the origin along -z: every pellet ends `dist` m out, the even ones on a wall. */
function ends(dist: number): PelletEnd[] {
  return pelletDirections(1, 0, 0, 0, WEAPONS.shotgun.hipSpreadDeg, PELLETS).map((d, i) => ({
    x: d.x * dist,
    y: d.y * dist,
    z: d.z * dist,
    wall: i % 2 === 0,
  }));
}

const meshes = (b: PelletBlasts) => b.group.children.filter((o) => o instanceof THREE.Mesh);
const points = (b: PelletBlasts) => b.group.children.filter((o) => o instanceof THREE.Points);

describe('writeStreak', () => {
  it('writes two crossed quads around the segment, narrow at the tail and wide at the head', () => {
    const pos = new Float32Array(8 * 3);
    writeStreak(pos, 0, 0, 0, 0, 0, 0, -10, 0.01, 0.04);
    const v = (i: number) => new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
    // Quad 1 lies in the horizontal plane, quad 2 in the vertical one (segment along -z).
    for (const [a, b, w, z] of [
      [0, 1, 0.01, 0],
      [3, 2, 0.04, -10],
      [4, 5, 0.01, 0],
      [7, 6, 0.04, -10],
    ] as const) {
      expect(v(a).z).toBeCloseTo(z);
      expect(v(b).z).toBeCloseTo(z);
      expect(v(a).distanceTo(v(b))).toBeCloseTo(2 * w);
    }
    expect(Math.abs(v(0).y)).toBeCloseTo(0);
    expect(Math.abs(v(4).x)).toBeCloseTo(0);
  });

  it('handles a vertical segment without NaNs', () => {
    const pos = new Float32Array(8 * 3);
    writeStreak(pos, 0, 0, 0, 0, 0, 5, 0, 0.01, 0.02);
    expect(Array.from(pos).every(Number.isFinite)).toBe(true);
  });

  it('keeps far streaks a few pixels wide, within bounds', () => {
    expect(farHalfWidth(1)).toBeCloseTo(0.01);
    expect(farHalfWidth(10)).toBeCloseTo(0.025);
    expect(farHalfWidth(300)).toBeCloseTo(0.05);
  });
});

describe('PelletBlasts', () => {
  it('draws one streak per pellet and one puff per wall hit, in one mesh and one Points', () => {
    const b = new PelletBlasts();
    b.spawn(new THREE.Vector3(0.1, -0.1, -0.7), ends(10), 0);
    b.update(0);
    expect(MAX_BLAST_PELLETS).toBeGreaterThanOrEqual(PELLETS);
    const [m] = meshes(b) as THREE.Mesh[];
    const [p] = points(b) as THREE.Points[];
    expect(meshes(b)).toHaveLength(1);
    expect(points(b)).toHaveLength(1);
    expect(m!.visible).toBe(true);
    expect(m!.geometry.drawRange.count).toBe(PELLETS * 12);
    expect(p!.geometry.drawRange.count).toBe(PELLETS / 2);
    // Each streak's head (vertices 2 and 3 of its first quad) sits around its pellet's end.
    const pos = m!.geometry.getAttribute('position');
    const e = ends(10);
    for (let i = 0; i < PELLETS; i++) {
      const head = new THREE.Vector3()
        .fromBufferAttribute(pos, i * 8 + 2)
        .add(new THREE.Vector3().fromBufferAttribute(pos, i * 8 + 3))
        .multiplyScalar(0.5);
      expect(head.distanceTo(new THREE.Vector3(e[i]!.x, e[i]!.y, e[i]!.z))).toBeLessThan(1e-4);
    }
    // Puffs are lifted off the wall toward the muzzle.
    const pp = p!.geometry.getAttribute('position');
    const first = new THREE.Vector3().fromBufferAttribute(pp, 0);
    expect(first.distanceTo(new THREE.Vector3(e[0]!.x, e[0]!.y, e[0]!.z))).toBeCloseTo(0.05, 3);
    b.dispose();
  });

  it('streaks fly out and fade within the tracer time; puffs grow and fade a little longer', () => {
    const b = new PelletBlasts();
    b.spawn(new THREE.Vector3(), ends(10), 1000);
    const [m] = meshes(b) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[];
    const [p] = points(b) as THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>[];
    b.update(1000);
    const tail0 = new THREE.Vector3().fromBufferAttribute(m!.geometry.getAttribute('position'), 0);
    const size0 = p!.material.size;
    b.update(1000 + BLAST_TRACER_MS / 2);
    const tail1 = new THREE.Vector3().fromBufferAttribute(m!.geometry.getAttribute('position'), 0);
    expect(tail1.length()).toBeGreaterThan(tail0.length() + 2); // the tail slid out toward the wall
    expect(m!.material.opacity).toBeLessThan(1);
    expect(m!.material.opacity).toBeGreaterThan(0.5);
    expect(p!.material.size).toBeGreaterThan(size0);
    b.update(1000 + BLAST_TRACER_MS + 1);
    expect(m!.visible).toBe(false);
    expect(p!.visible).toBe(true);
    b.update(1000 + PUFF_MS + 1);
    expect(p!.visible).toBe(false);
    b.dispose();
  });

  it('reuses a small pool: at most MAX_BLASTS slots, finished ones first, then the oldest', () => {
    const b = new PelletBlasts();
    for (let i = 0; i < 10; i++) {
      b.spawn(new THREE.Vector3(), ends(5), i);
      b.update(i);
    }
    expect(b.slotCount).toBe(MAX_BLASTS);
    expect(meshes(b)).toHaveLength(MAX_BLASTS);
    // Long after: every slot is free, and a new blast takes one without growing the pool.
    b.update(10_000);
    b.spawn(new THREE.Vector3(), ends(5), 10_000);
    expect(b.slotCount).toBe(MAX_BLASTS);
    // Spaced-out blasts never need a second slot.
    const c = new PelletBlasts();
    for (let i = 0; i < 5; i++) {
      c.spawn(new THREE.Vector3(), ends(5), i * 1000);
      c.update(i * 1000 + PUFF_MS + 1);
    }
    expect(c.slotCount).toBe(1);
    b.dispose();
    c.dispose();
    expect(b.group.children).toHaveLength(0);
  });

  it('a blast with no wall hits draws no puffs', () => {
    const b = new PelletBlasts();
    b.spawn(
      new THREE.Vector3(),
      ends(10).map((e) => ({ ...e, wall: false })),
      0,
    );
    b.update(10);
    expect((points(b)[0] as THREE.Points).visible).toBe(false);
    b.dispose();
  });
});
