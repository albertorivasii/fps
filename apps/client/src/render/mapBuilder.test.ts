import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { maps } from '@game/shared';
import type { MapData } from '@game/shared';
import { GeometryBuilder } from './geometryBuilder';
import { LADDER_MATERIAL, addRamp, buildMap } from './mapBuilder';
import { AO_MATERIAL } from './mapDetail';
import { PAPER_MATERIAL, VEGETATION_MATERIAL } from './scatter';

/** Every face normal should point away from the solid's center. */
function expectOutwardNormals(g: THREE.BufferGeometry) {
  const pos = g.getAttribute('position');
  // Interior reference point: centroid of the unique corners (strictly inside a convex solid).
  const corners = new Map<string, THREE.Vector3>();
  for (let i = 0; i < pos.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(pos, i);
    corners.set(
      v
        .toArray()
        .map((x) => x.toFixed(4))
        .join(','),
      v,
    );
  }
  const c = new THREE.Vector3();
  for (const v of corners.values()) c.add(v);
  c.divideScalar(corners.size);
  const nrm = g.getAttribute('normal');
  const idx = g.getIndex()!;
  const a = new THREE.Vector3(),
    b = new THREE.Vector3(),
    d = new THREE.Vector3(),
    n = new THREE.Vector3(),
    geomN = new THREE.Vector3();
  for (let i = 0; i < idx.count; i += 3) {
    a.fromBufferAttribute(pos, idx.getX(i));
    b.fromBufferAttribute(pos, idx.getX(i + 1));
    d.fromBufferAttribute(pos, idx.getX(i + 2));
    geomN.subVectors(b, a).cross(d.clone().sub(a));
    if (geomN.lengthSq() < 1e-12) continue; // degenerate fan triangle
    n.fromBufferAttribute(nrm, idx.getX(i));
    // Winding agrees with the stored normal (counter-clockwise = front)...
    expect(geomN.normalize().dot(n)).toBeGreaterThan(0.99);
    // ...and the face points outward.
    const centroid = a.clone().add(b).add(d).divideScalar(3);
    expect(centroid.sub(c).dot(n)).toBeGreaterThan(0);
  }
}

describe('GeometryBuilder', () => {
  it('builds a closed box with outward, CCW faces and world-space UVs', () => {
    const gb = new GeometryBuilder();
    gb.box([1, 0, 2], [3, 1, 5]);
    const g = gb.build();
    expect(g.getAttribute('position').count).toBe(24);
    expect(g.getIndex()!.count).toBe(36);
    expectOutwardNormals(g);
    // Top face UVs span 2 x 3 m.
    const uv = g.getAttribute('uv');
    const us = [0, 1, 2, 3].map((i) => uv.getX(i));
    const vs = [0, 1, 2, 3].map((i) => uv.getY(i));
    expect(Math.max(...us) - Math.min(...us)).toBeCloseTo(2);
    expect(Math.max(...vs) - Math.min(...vs)).toBeCloseTo(3);
  });

  it('skips the bottom face and degenerate boxes', () => {
    const gb = new GeometryBuilder();
    gb.box([0, 0, 0], [1, 1, 1], true);
    gb.box([0, 0, 0], [0, 1, 1]);
    expect(gb.vertexCount).toBe(20);
  });

  it('builds ramps as outward-facing wedges in any direction', () => {
    for (const to of [
      [0, 3.5, -6],
      [0, 3.5, 6],
      [6, 3.5, 0],
      [-4, 2, 4],
    ]) {
      const gb = new GeometryBuilder();
      addRamp(gb, [0, 0, 0], to, 2);
      const g = gb.build();
      expect(g.getAttribute('position').count).toBeGreaterThan(0);
      expectOutwardNormals(g);
      expect(g.boundingBox!.max.y).toBeCloseTo(to[1]!);
      expect(g.boundingBox!.min.y).toBeCloseTo(0);
    }
  });
});

describe('buildMap', () => {
  const map = maps['test-box'];

  it('merges geometry into one mesh per material', () => {
    const built = buildMap(map);
    const materials = new Set([
      ...map.brushes.map((b) => b.material),
      ...map.ramps.map((r) => r.material),
    ]);
    if (map.ladders.length) materials.add(LADDER_MATERIAL);
    // The dressing adds its own few: crate battens (wood) and the contact-shadow overlay.
    // Ground scatter adds grit (concrete on asphalt), weeds and paper.
    const extras = new Set(['wood', 'concrete', AO_MATERIAL, VEGETATION_MATERIAL, PAPER_MATERIAL]);
    for (const name of materials) expect(built.meshes.has(name)).toBe(true);
    for (const name of built.meshes.keys())
      expect(materials.has(name) || extras.has(name), name).toBe(true);
    expect(built.root.children.length).toBe(built.meshes.size);
    expect(built.stats.drawCalls).toBe(built.meshes.size);
    for (const [name, m] of built.meshes) {
      // The overlay is a blended decal: it must not cast, and darkening it again would double up.
      const scatter = name === VEGETATION_MATERIAL || name === PAPER_MATERIAL;
      expect(m.castShadow).toBe(name !== AO_MATERIAL && !scatter);
      expect(m.receiveShadow).toBe(name !== AO_MATERIAL);
    }
    built.dispose();
  });

  it('computes the AABB from geometry, including below-ground brushes', () => {
    const sunken: MapData = {
      ...map,
      brushes: [...map.brushes, { min: [-5, -1.5, -5], max: [5, -1, 5], material: 'sand' }],
    };
    const built = buildMap(sunken);
    expect(built.aabb.min.y).toBeCloseTo(-1.5);
    expect(built.aabb.max.y).toBeGreaterThanOrEqual(3.5);
    built.dispose();
  });

  it('places ladder geometry between the wall face and the climber', () => {
    const built = buildMap(map);
    const ladder = built.meshes.get(LADDER_MATERIAL)!;
    const bb = ladder.geometry.boundingBox!;
    const l = map.ladders[0]!; // facing +x at x = 8: rails sit just west of the wall
    expect(l.facing).toBe('+x');
    expect(bb.max.x).toBeLessThanOrEqual(l.base[0] + 1e-6);
    expect(bb.min.x).toBeGreaterThan(l.base[0] - 0.3);
    expect(bb.min.y).toBeCloseTo(l.base[1]);
    built.dispose();
  });

  it('uses one draw call per material even for many brushes', () => {
    const many = (count: number): MapData => ({
      ...map,
      brushes: Array.from({ length: count }, (_, i) => ({
        min: [i, 0, 0] as [number, number, number],
        max: [i + 0.5, 1, 1] as [number, number, number],
        material: i % 2 ? 'concrete' : 'crate_wood',
      })),
      ramps: [],
      ladders: [],
    });
    const built = buildMap(many(500));
    // concrete, crate_wood, and the battens' wood: the same three as for a handful of brushes.
    expect([...built.meshes.keys()].sort()).toEqual(['concrete', 'crate_wood', 'wood']);
    expect(buildMap(many(4)).meshes.size).toBe(built.meshes.size);
    built.dispose();
  });
});
