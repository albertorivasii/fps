// Map JSON -> Three.js scene graph. Brushes, ramps, ladders and props are merged into one mesh per
// material, which keeps draw calls to roughly the number of materials (doc 12). Brushes are dressed by
// tag and material (mapDetail.ts) and props are procedural models (props.ts); both are render-only.
// Collision is NOT built here: it comes from the shared Rapier world (track C) using the same JSON.
import * as THREE from 'three';
import { LADDER } from '@game/shared';
import type { Facing, MapData, MapProp } from '@game/shared';
import { GeometryBuilder } from './geometryBuilder';
import type { Placement } from './geometryBuilder';
import {
  AO_LIFT,
  AO_MATERIAL,
  DARK_MATERIAL,
  Solids,
  dressBrushes,
  groundShade,
} from './mapDetail';
import type { DetailCtx, DetailLevel } from './mapDetail';
import { MaterialLibrary } from './materials';
import { FALLBACK_PROP, propDef } from './props';
import { PAPER_MATERIAL, VEGETATION_MATERIAL, scatterGround } from './scatter';

export const LADDER_MATERIAL = 'ladder';
/** Key prefix in `BuiltMap.meshes` for scenery outside the map bounds. */
export const BACKDROP_PREFIX = 'backdrop:';

export interface BuildMapOptions {
  /**
   * 'full' (default) adds trim, frames, crate battens and fine prop parts; 'low' keeps the shapes,
   * shading and contact shadows but drops the small parts. Same draw calls either way.
   */
  detail?: DetailLevel;
  /** Ground scatter (`scatter.ts`) on full detail. Default true; tests of single brushes turn it off. */
  scatter?: boolean;
}

export interface BuiltMap {
  root: THREE.Group;
  /**
   * One mesh per material name for the playable map (plus `detail_ao`, the contact-shadow overlay), and
   * one per material under `backdrop:<name>` for scenery outside the bounds.
   */
  meshes: Map<string, THREE.Mesh>;
  /**
   * AABB of the playable geometry (not the declared `bounds`, which may not include e.g. a sunken wadi).
   * Backdrop scenery is left out so the sun's shadow map stays fitted to the map.
   */
  aabb: THREE.Box3;
  materials: MaterialLibrary;
  /** Totals for the whole map, to check against the doc 12 budgets. */
  stats: { triangles: number; drawCalls: number };
  /** Prop model names with no builder (drawn as a small crate). */
  unknownProps: string[];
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

/** Materials this file owns (not in the shared library): the near-black detail color and the AO overlay. */
function ownMaterial(name: string): THREE.Material | null {
  if (name === DARK_MATERIAL)
    return new THREE.MeshStandardMaterial({
      name,
      color: new THREE.Color('#1a1b1d'),
      roughness: 0.6,
      metalness: 0.1,
      vertexColors: true,
    });
  if (name === VEGETATION_MATERIAL)
    return new THREE.MeshStandardMaterial({
      name,
      color: 0xffffff, // the builder tint carries the colour
      roughness: 0.85,
      metalness: 0,
      vertexColors: true,
      side: THREE.DoubleSide,
    });
  if (name === PAPER_MATERIAL)
    return new THREE.MeshStandardMaterial({
      name,
      color: 0xffffff,
      roughness: 0.9,
      metalness: 0,
      vertexColors: true,
      side: THREE.DoubleSide,
    });
  if (name === AO_MATERIAL)
    return new THREE.MeshBasicMaterial({
      name,
      color: 0x000000,
      vertexColors: true, // RGBA: the alpha channel is the darkening
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
  return null;
}

function scaleOf(p: MapProp): [number, number, number] {
  const s = p.scale;
  if (typeof s === 'number') return [s, s, s];
  return s ? [s[0], s[1], s[2]] : [1, 1, 1];
}

export function buildMap(
  map: MapData,
  materials = new MaterialLibrary(),
  opts: BuildMapOptions = {},
): BuiltMap {
  const builders = new Map<string, GeometryBuilder>();
  let layer = '';
  let placement: Placement | null = null;
  const get = (name: string) => {
    // The contact-shadow overlay only exists on the playable map.
    const key = name === AO_MATERIAL ? name : layer + name;
    let g = builders.get(key);
    if (!g) builders.set(key, (g = new GeometryBuilder()));
    g.placement = placement;
    return g;
  };

  const solids = new Solids(map.brushes);
  const ctx: DetailCtx = {
    map,
    detail: opts.detail ?? 'full',
    solids,
    get,
    place(p, fn) {
      const before = placement;
      placement = p;
      try {
        fn();
      } finally {
        placement = before;
        for (const g of builders.values()) g.placement = before;
      }
    },
    blob(lx, ly, lz, radius, alpha = 0.4) {
      if (layer) return;
      let [x, y, z] = [lx, ly, lz];
      let r = radius;
      if (placement) {
        const c = Math.cos(placement.yaw),
          s = Math.sin(placement.yaw);
        const sx = lx * placement.scale[0],
          sz = lz * placement.scale[2];
        x = placement.pos[0] + sx * c + sz * s;
        y = placement.pos[1] + ly * placement.scale[1];
        z = placement.pos[2] - sx * s + sz * c;
        r *= Math.max(placement.scale[0], placement.scale[2]);
      }
      // Only on a surface: a blob hanging in the air (on a ramp, past a ledge) would be worse than none.
      const onSurface = (px: number, pz: number) => {
        const ground = solids.topBelow(px, pz, y + 0.05);
        return ground !== null && Math.abs(ground - y) < 1e-3;
      };
      if (!onSurface(x, z)) return;
      const g = get(AO_MATERIAL);
      const saved = g.placement;
      g.placement = null;
      const n = 10;
      const rim = (i: number): [number, number, number] => {
        const t = -(i / n) * Math.PI * 2;
        // Pull the rim in where the surface ends (next to a ledge).
        for (const k of [1, 0.7, 0.4, 0.15]) {
          const px = x + Math.cos(t) * r * k,
            pz = z + Math.sin(t) * r * k;
          if (onSurface(px, pz)) return [px, y + AO_LIFT, pz];
        }
        return [x, y + AO_LIFT, z];
      };
      for (let i = 0; i < n; i++)
        g.polygon([[x, y + AO_LIFT, z], rim(i), rim(i + 1)], undefined, [alpha, 0, 0]);
      g.placement = saved;
    },
  };

  // A prop that stands in for a brush (a round tank on a square collision box) draws instead of it.
  const inBounds = (p: MapProp) =>
    p.pos[0] >= map.bounds.min[0] &&
    p.pos[0] <= map.bounds.max[0] &&
    p.pos[2] >= map.bounds.min[2] &&
    p.pos[2] <= map.bounds.max[2];
  const fitted = new Map<MapProp, number>();
  for (const p of map.props) {
    if (!propDef(p.model)?.fits) continue;
    const i = map.brushes.findIndex(
      (b) =>
        Math.abs(b.min[1] - p.pos[1]) < 0.01 &&
        Math.abs((b.min[0] + b.max[0]) / 2 - p.pos[0]) < 0.05 &&
        Math.abs((b.min[2] + b.max[2]) / 2 - p.pos[2]) < 0.05 &&
        b.max[0] - b.min[0] <= 6 &&
        b.max[2] - b.min[2] <= 6,
    );
    if (i >= 0) fitted.set(p, i);
  }

  dressBrushes(ctx, new Set(fitted.values()));
  if (opts.scatter !== false) scatterGround(ctx);
  for (const r of map.ramps) {
    const g = get(r.material);
    // Match the tone of the tessellated floor it meets.
    const k = groundShade(r.to[0], r.to[2]);
    g.tint = [k, k, k];
    addRamp(g, r.from, r.to, r.width);
    g.tint = [1, 1, 1];
  }
  for (const l of map.ladders) addLadder(get(LADDER_MATERIAL), l.base, l.height, l.facing);

  const unknown = new Set<string>();
  map.props.forEach((p, i) => {
    let def = propDef(p.model);
    if (!def) {
      unknown.add(p.model);
      def = FALLBACK_PROP;
    }
    layer = inBounds(p) ? '' : BACKDROP_PREFIX;
    const brush = fitted.get(p);
    const b = brush === undefined ? undefined : map.brushes[brush]!;
    const fit = b && {
      size: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]] as const,
      material: b.material,
    };
    const yaw = fit ? 0 : (p.yaw * Math.PI) / 180;
    const build = def.build.bind(def);
    ctx.place({ pos: p.pos, yaw, scale: fit ? [1, 1, 1] : scaleOf(p) }, () =>
      build(ctx, i + 1, fit),
    );
    layer = '';
  });
  if (unknown.size)
    console.warn(`map ${map.id}: no model for prop(s) ${[...unknown].join(', ')}; drew a crate`);

  const root = new THREE.Group();
  root.name = `map:${map.id}`;
  const meshes = new Map<string, THREE.Mesh>();
  const own: THREE.Material[] = [];
  const aabb = new THREE.Box3();
  let triangles = 0;
  for (const [key, gb] of builders) {
    if (gb.vertexCount === 0) continue;
    const backdrop = key.startsWith(BACKDROP_PREFIX);
    const name = backdrop ? key.slice(BACKDROP_PREFIX.length) : key;
    const overlay = name === AO_MATERIAL;
    const geom = gb.build({ alpha: overlay });
    let material = ownMaterial(name);
    if (material) own.push(material);
    else {
      // Vertex colors carry the baked shading; they multiply the texture or flat color.
      const m = materials.get(name);
      if (!m.vertexColors) {
        m.vertexColors = true;
        m.needsUpdate = true;
      }
      material = m;
    }
    const mesh = new THREE.Mesh(geom, material);
    mesh.name = `map:${map.id}:${key}`;
    // Backdrop scenery sits outside the fitted shadow camera, so it neither casts nor receives. Ground
    // scatter is too small and thin to cast a useful shadow.
    const litter = name === VEGETATION_MATERIAL || name === PAPER_MATERIAL;
    mesh.castShadow = !backdrop && !overlay && !litter;
    mesh.receiveShadow = !backdrop && !overlay;
    mesh.matrixAutoUpdate = false;
    if (overlay) mesh.renderOrder = 1;
    root.add(mesh);
    meshes.set(key, mesh);
    triangles += gb.triangleCount;
    if (!backdrop && !overlay) aabb.union(geom.boundingBox!);
  }
  if (aabb.isEmpty())
    aabb.set(new THREE.Vector3(...map.bounds.min), new THREE.Vector3(...map.bounds.max));

  return {
    root,
    meshes,
    aabb,
    materials,
    stats: { triangles, drawCalls: meshes.size },
    unknownProps: [...unknown],
    dispose() {
      for (const m of meshes.values()) m.geometry.dispose();
      for (const m of own) m.dispose();
      materials.dispose();
      root.removeFromParent();
    },
  };
}
