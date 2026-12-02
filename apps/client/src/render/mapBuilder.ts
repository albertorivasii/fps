// Map JSON -> Three.js scene graph. Brushes, ramps, ladders, and placeholder props are merged into one
// mesh per material, which keeps draw calls to roughly the number of materials (doc 12).
// Collision is NOT built here: it comes from the shared Rapier world (track C) using the same JSON.
import * as THREE from 'three';
import { LADDER } from '@game/shared';
import type { Facing, MapData } from '@game/shared';
import { GeometryBuilder } from './geometryBuilder';
import { MaterialLibrary } from './materials';

export const LADDER_MATERIAL = 'ladder';
export const PROP_MATERIAL = 'prop_placeholder';

export interface BuiltMap {
  root: THREE.Group;
  /** One mesh per material name. */
  meshes: Map<string, THREE.Mesh>;
  /** AABB of all geometry (not the declared `bounds`, which may not include e.g. a sunken wadi). */
  aabb: THREE.Box3;
  materials: MaterialLibrary;
  dispose(): void;
}

/** Unit vector the climber faces (toward the wall), per the schema. */
export const FACING_VEC: Record<Facing, readonly [number, number]> = {
  '+x': [1, 0],
  '-x': [-1, 0],
  '+z': [0, 1],
  '-z': [0, -1],
};

/** Ramp as a wedge: sloped top from the low edge (`from`) to the high edge (`to`), solid down to the lower end. */
export function addRamp(
  b: GeometryBuilder,
  from: readonly number[],
  to: readonly number[],
  width: number,
): void {
  const [fx, fy, fz] = from as [number, number, number];
  const [tx, ty, tz] = to as [number, number, number];
  const len = Math.hypot(tx - fx, tz - fz);
  if (len < 1e-6 || width <= 0) return;
  // Local frame: x = right of the uphill direction, z = downhill (so x, y, z stay right-handed).
  const dx = (tx - fx) / len,
    dz = (tz - fz) / len;
  const rx = -dz * (width / 2),
    rz = dx * (width / 2);
  const bottom = Math.min(fy, ty);
  type P = [number, number, number];
  // z0 = high end (to), z1 = low end (from)
  const c: P[] = [
    [tx - rx, bottom, tz - rz],
    [tx + rx, bottom, tz + rz],
    [fx + rx, bottom, fz + rz],
    [fx - rx, bottom, fz - rz],
    [tx - rx, ty, tz - rz],
    [tx + rx, ty, tz + rz],
    [fx + rx, fy, fz + rz],
    [fx - rx, fy, fz - rz],
  ];
  b.hexahedron(c, true);
}

/** Two rails and rungs every 0.3 m, standing just off the wall face. */
export function addLadder(
  b: GeometryBuilder,
  base: readonly number[],
  height: number,
  facing: Facing,
): void {
  const [bx, by, bz] = base as [number, number, number];
  const [fx, fz] = FACING_VEC[facing];
  const out = 0.08; // distance of the rail centers from the wall face
  const half = LADDER.halfWidth * 0.85;
  const cx = bx - fx * out,
    cz = bz - fz * out;
  // Lateral axis (perpendicular to facing).
  const lx = -fz,
    lz = fx;
  const box = (lateral: number, y0: number, y1: number, hw: number, hd: number) => {
    const px = cx + lx * lateral,
      pz = cz + lz * lateral;
    const ex = Math.abs(lx) * hw + Math.abs(fx) * hd;
    const ez = Math.abs(lz) * hw + Math.abs(fz) * hd;
    b.box([px - ex, y0, pz - ez], [px + ex, y1, pz + ez]);
  };
  const top = by + height + 0.9; // rails stick up past the ledge as a visual cue
  box(-half, by, top, 0.03, 0.03);
  box(half, by, top, 0.03, 0.03);
  for (let y = by + 0.3; y < by + height + 0.01; y += 0.3) box(0, y - 0.02, y + 0.02, half, 0.02);
}

export function buildMap(map: MapData, materials = new MaterialLibrary()): BuiltMap {
  const builders = new Map<string, GeometryBuilder>();
  const get = (name: string) => {
    let g = builders.get(name);
    if (!g) builders.set(name, (g = new GeometryBuilder()));
    return g;
  };

  for (const br of map.brushes) {
    // Floors never show their underside.
    get(br.material).box(br.min, br.max, br.tags?.includes('floor') ?? false);
  }
  for (const r of map.ramps) addRamp(get(r.material), r.from, r.to, r.width);
  for (const l of map.ladders) addLadder(get(LADDER_MATERIAL), l.base, l.height, l.facing);
  // Props are optional art. Until the art pass loads models, show a 1 m placeholder box.
  for (const p of map.props)
    get(PROP_MATERIAL).orientedBox(p.pos, [1, 1, 1], (p.yaw * Math.PI) / 180);

  const root = new THREE.Group();
  root.name = `map:${map.id}`;
  const meshes = new Map<string, THREE.Mesh>();
  const aabb = new THREE.Box3();
  for (const [name, gb] of builders) {
    if (gb.vertexCount === 0) continue;
    const geom = gb.build();
    const mesh = new THREE.Mesh(geom, materials.get(name));
    mesh.name = `map:${map.id}:${name}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    root.add(mesh);
    meshes.set(name, mesh);
    aabb.union(geom.boundingBox!);
  }
  if (aabb.isEmpty())
    aabb.set(new THREE.Vector3(...map.bounds.min), new THREE.Vector3(...map.bounds.max));

  return {
    root,
    meshes,
    aabb,
    materials,
    dispose() {
      for (const m of meshes.values()) m.geometry.dispose();
      materials.dispose();
      root.removeFromParent();
    },
  };
}
