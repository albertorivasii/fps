// Track I2: the map dressing and procedural props are render-only. These tests pin that down (collision
// data untouched, dressed brushes stay in their boxes, decoration keeps out of the way) and guard the
// doc 12 budgets.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { maps } from '@game/shared';
import type { MapBrush, MapData, MapProp } from '@game/shared';
import { GeometryBuilder } from './geometryBuilder';
import { BACKDROP_PREFIX, buildMap } from './mapBuilder';
import { AO_LIFT, AO_MATERIAL, DARK_MATERIAL, Solids, styleFor } from './mapDetail';
import { PROP_MODELS, propDef } from './props';

const desert = maps['desert-outpost'];
const base = maps['test-box'];

/** Single-brush fixtures measure one object's bounds, so the floor around it stays clean. */
const NO_SCATTER = { scatter: false } as const;

/** A floor and one brush on it. */
function single(brush: MapBrush, extra: Partial<MapData> = {}): MapData {
  return {
    ...base,
    brushes: [
      { min: [-20, -1, -20], max: [20, 0, 20], material: 'asphalt', tags: ['floor'] },
      brush,
    ],
    ramps: [],
    ladders: [],
    props: [],
    ...extra,
  };
}

/** Bounds of everything drawn except the floor's own material and the contact-shadow overlay. */
function boundsOf(built: ReturnType<typeof buildMap>, skip: string[]): THREE.Box3 {
  const box = new THREE.Box3();
  for (const [name, m] of built.meshes)
    if (!skip.includes(name) && name !== AO_MATERIAL) box.union(m.geometry.boundingBox!);
  return box;
}

function triangles(built: ReturnType<typeof buildMap>, filter: (name: string) => boolean): number {
  let n = 0;
  for (const [name, m] of built.meshes) if (filter(name)) n += m.geometry.getIndex()!.count / 3;
  return n;
}

describe('GeometryBuilder shapes', () => {
  it('winds cylinders and beams outward', () => {
    for (const make of [
      (g: GeometryBuilder) => g.cylinder([1, 0, 2], [1, 2, 2], 0.5, 0.5, 12),
      (g: GeometryBuilder) => g.cylinder([0, 1, 0], [3, 1, 0], 0.4, 0.2, 8),
      (g: GeometryBuilder) => g.cylinder([0, 0, 0], [1, 2, 3], 0.3, 0, 8),
      (g: GeometryBuilder) => g.beam([0, 0, 0], [2, 3, 1], 0.2),
      (g: GeometryBuilder) => g.beam([0, 0, 0], [0, 3, 0], 0.2),
    ]) {
      const gb = new GeometryBuilder();
      make(gb);
      const g = gb.build();
      const pos = g.getAttribute('position'),
        nrm = g.getAttribute('normal'),
        idx = g.getIndex()!;
      const c = g.boundingBox!.getCenter(new THREE.Vector3());
      const a = new THREE.Vector3(),
        b = new THREE.Vector3(),
        d = new THREE.Vector3(),
        n = new THREE.Vector3();
      expect(idx.count).toBeGreaterThan(0);
      for (let i = 0; i < idx.count; i += 3) {
        a.fromBufferAttribute(pos, idx.getX(i));
        b.fromBufferAttribute(pos, idx.getX(i + 1));
        d.fromBufferAttribute(pos, idx.getX(i + 2));
        const face = b.clone().sub(a).cross(d.clone().sub(a));
        if (face.lengthSq() < 1e-12) continue;
        face.normalize();
        // Counter-clockwise faces point away from the solid's middle, and agree with the stored normals.
        expect(face.dot(a.clone().add(b).add(d).divideScalar(3).sub(c))).toBeGreaterThan(0);
        expect(face.dot(n.fromBufferAttribute(nrm, idx.getX(i)))).toBeGreaterThan(0.8);
      }
    }
  });

  it('applies a placement (scale, then yaw, then position) and keeps colors', () => {
    const gb = new GeometryBuilder();
    gb.placement = { pos: [10, 1, 20], yaw: Math.PI / 2, scale: [2, 1, 1] };
    gb.tint = [0.5, 1, 1];
    gb.box([0, 0, -0.5], [1, 1, 0.5]);
    const g = gb.build();
    // Local +x (2 m after scale) turns to world -z.
    expect(g.boundingBox!.min.z).toBeCloseTo(18);
    expect(g.boundingBox!.max.z).toBeCloseTo(20);
    expect(g.boundingBox!.min.x).toBeCloseTo(9.5);
    expect(g.boundingBox!.max.y).toBeCloseTo(2);
    const col = g.getAttribute('color');
    expect(col.itemSize).toBe(3);
    expect(col.getX(0)).toBeCloseTo(0.5);
    expect(gb.build({ alpha: true }).getAttribute('color').itemSize).toBe(4);
  });
});

describe('map dressing is render-only', () => {
  // FNV-1a of everything the sim and the validator read. Decorative edits (props, materials, dressing
  // tags, fog) do not change it; if one of these fails, a "polish" change moved gameplay geometry.
  // desert-outpost history: 94438d2c as track G built it; 81b3d179 after the two deliberate gameplay
  // fixes (midfield collapsed-wall connector opened as a dog-leg; the well's solid board replaced by
  // two posts and a beam); ab234aeb after two spawns that faced a wall within 4 m were re-aimed (yaw
  // only, positions unchanged); 9d1fe236 after the mudbrick roof parapets were raised 0.9 -> 1.35 m
  // to cover a standing player to mid-chest (s16); 7cd9aaf1 after the back (north) gate was left
  // ajar: one leaf closed, the other swung open, a 1.85 m way through (s17). Downtown is as its map track left it, before any props. drydock:
  // 58f75e53 as track G built it; d43b69f2 after two vaultable windows were cut into the office (s12).
  it.each([
    ['desert-outpost', '7cd9aaf1'],
    ['downtown-crossroads', '31d260ec'],
    ['drydock', 'd43b69f2'],
  ] as const)('pins the collision, ladders, spawns and lanes of %s', (id, pinned) => {
    const map = maps[id];
    const s = JSON.stringify({
      bounds: map.bounds,
      brushes: map.brushes.map((b) => [
        b.min,
        b.max,
        (b.tags ?? []).includes('platform'),
        (b.tags ?? []).includes('floor'),
      ]),
      ramps: map.ramps.map((r) => [r.from, r.to, r.width]),
      ladders: map.ladders,
      spawns: map.spawns,
      lanes: map.lanes,
    });
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    expect((h >>> 0).toString(16)).toBe(pinned);
    expect(map.props.every((p) => p.collide === 'none')).toBe(true);
  });

  const SHAPES: [string, MapBrush][] = [
    ['wall', { min: [0, 0, 0], max: [6, 3, 0.4], material: 'adobe_wall', tags: ['wall'] }],
    ['door', { min: [0, 0, 0], max: [4, 3, 0.5], material: 'adobe_wall', tags: ['wall', 'door'] }],
    ['rock', { min: [0, 0, 0], max: [2.2, 1.1, 1.5], material: 'rock', tags: ['rocks'] }],
    ['truck', { min: [0, 0, 0], max: [5, 1.8, 2], material: 'rusted_metal', tags: ['truck'] }],
    ['car', { min: [0, 0, 0], max: [2, 1.5, 4.5], material: 'taxi_yellow', tags: ['car'] }],
    ['bus', { min: [0, 0, 0], max: [11, 3, 2.6], material: 'metal', tags: ['bus'] }],
    ['drums', { min: [0, 0, 0], max: [1.2, 1.1, 1.2], material: 'rusted_metal', tags: ['drums'] }],
    ['machine', { min: [0, 0, 0], max: [3, 1.4, 2], material: 'rusted_metal', tags: ['pump'] }],
    ['pipe', { min: [0, 0, 0], max: [1, 3.2, 1], material: 'rusted_metal', tags: ['pipe'] }],
    ['counter', { min: [0, 0, 0], max: [3, 1, 0.9], material: 'wood', tags: ['stall'] }],
    ['well', { min: [0, 0, 0], max: [2, 0.9, 2], material: 'concrete', tags: ['well'] }],
    ['crate', { min: [0, 0, 0], max: [1.2, 1.2, 1.2], material: 'wood_crate', tags: ['cover'] }],
    ['crate stack', { min: [0, 0, 0], max: [1.6, 2.5, 1.2], material: 'wood_crate' }],
    ['container', { min: [0, 0, 0], max: [6, 2.6, 2.4], material: 'container_red' }],
    ['plain', { min: [0, 0, 0], max: [0.5, 4.7, 0.5], material: 'metal' }],
    ['dumpster', { min: [0, 0, 0], max: [2, 1.3, 1.1], material: 'metal', tags: ['dumpster'] }],
    ['planter', { min: [0, 0, 0], max: [2.6, 0.9, 1], material: 'concrete', tags: ['planter'] }],
    [
      'phone booth',
      { min: [0, 0, 0], max: [1.9, 2.5, 2], material: 'metal', tags: ['phone-booth'] },
    ],
    ['kiosk', { min: [0, 0, 0], max: [3, 2.6, 2], material: 'metal', tags: ['kiosk'] }],
    [
      'guard booth',
      { min: [0, 0, 0], max: [2.5, 2.6, 2.5], material: 'concrete', tags: ['booth'] },
    ],
    ['AC unit', { min: [0, 0, 0], max: [1.6, 1.2, 1.5], material: 'metal', tags: ['ac-unit'] }],
    ['lockers', { min: [0, 0, 0], max: [0.6, 2.1, 6], material: 'metal', tags: ['lockers'] }],
    ['dryer bank', { min: [0, 0, 0], max: [7.2, 2.1, 0.8], material: 'metal', tags: ['dryers'] }],
    ['washers', { min: [0, 0, 0], max: [2.8, 1.1, 0.8], material: 'metal', tags: ['washers'] }],
    ['shelf', { min: [0, 0, 0], max: [2.6, 1.9, 0.6], material: 'wood', tags: ['shelf'] }],
    ['pallet rack', { min: [0, 0, 0], max: [9, 5.4, 1.2], material: 'wood', tags: ['rack'] }],
    ['plastic barrier', { min: [0, 0, 0], max: [5, 1, 0.5], material: 'barrier_orange' }],
    [
      'kerb barrier',
      { min: [0, 0, 0], max: [0.5, 0.9, 3], material: 'concrete', tags: ['barrier'] },
    ],
    ['hoarding', { min: [0, 0, 0], max: [6.7, 2.3, 0.4], material: 'barrier_orange' }],
    ['billboard', { min: [0, 0, 0], max: [6, 2.5, 0.2], material: 'metal', tags: ['billboard'] }],
    [
      'bollard',
      { min: [0, 0, 0], max: [0.7, 0.9, 0.7], material: 'rusted_metal', tags: ['bollard'] },
    ],
    ['cable reel', { min: [0, 0, 0], max: [1.6, 2, 1.6], material: 'wood', tags: ['reel'] }],
    ['rope coil', { min: [0, 0, 0], max: [1.4, 0.6, 1.4], material: 'wood', tags: ['rope'] }],
    [
      'forklift',
      { min: [0, 0, 0], max: [1.4, 2.1, 2.6], material: 'container_yellow', tags: ['forklift'] },
    ],
    ['train car', { min: [0, 0, 0], max: [2.8, 3, 16], material: 'metal', tags: ['train'] }],
    ['ship side', { min: [0, 0, 0], max: [2.5, 10, 30], material: 'ship_hull', tags: ['wall'] }],
  ];

  it.each(SHAPES)('draws a %s inside its collision box, with its top where you stand', (_n, b) => {
    for (const detail of ['full', 'low'] as const) {
      const built = buildMap(single(b), undefined, { detail, scatter: false });
      const box = boundsOf(built, ['asphalt']);
      expect(box.isEmpty()).toBe(false);
      // Trim may sit a few centimetres proud; nothing may stick out further than that.
      const slack = 0.08;
      for (const axis of ['x', 'y', 'z'] as const) {
        const k = { x: 0, y: 1, z: 2 }[axis];
        expect(box.min[axis]).toBeGreaterThanOrEqual(b.min[k]! - slack);
        expect(box.max[axis]).toBeLessThanOrEqual(b.max[k]! + slack);
        // ...and the object fills its box: no big invisible margin to bump into or shoot at.
        expect(box.min[axis]).toBeLessThan(b.min[k]! + 0.2);
        expect(box.max[axis]).toBeGreaterThan(b.max[k]! - 0.2);
      }
      expect(box.max.y).toBeGreaterThanOrEqual(b.max[1] - 1e-6);
      expect(box.max.y).toBeLessThanOrEqual(b.max[1] + 0.02);
      built.dispose();
    }
  });

  it('gives a roof slab a fascia only a few centimetres proud', () => {
    const roof: MapBrush = {
      min: [0, 3.2, 0],
      max: [8, 3.5, 6],
      material: 'rusted_metal',
      tags: ['platform', 'roof'],
    };
    expect(styleFor(roof)).toBe('slab');
    const built = buildMap(single(roof), undefined, NO_SCATTER);
    const box = boundsOf(built, ['asphalt']);
    expect(box.min.x).toBeCloseTo(-0.05, 5);
    expect(box.max.z).toBeCloseTo(6.05, 5);
    expect(box.max.y).toBeLessThanOrEqual(3.52);
    built.dispose();
  });

  it('only dresses cloth as an awning, and draws a multi-brush truck part by part', () => {
    const canopy: MapBrush = {
      min: [0, 4.9, 0],
      max: [4.4, 5.2, 0.3],
      material: 'metal',
      tags: ['awning'],
    };
    expect(styleFor(canopy)).toBe('slab');
    expect(styleFor({ ...canopy, material: 'canvas' })).toBe('awning');
    // No stripes, valance or poles reaching down from a steel arm.
    expect(
      boundsOf(buildMap(single(canopy), undefined, NO_SCATTER), ['asphalt']).min.y,
    ).toBeGreaterThan(4.8);

    const chassis: MapBrush = {
      min: [0, 0, 0],
      max: [2.5, 1, 6],
      material: 'rusted_metal',
      tags: ['truck'],
    };
    const load: MapBrush = {
      min: [0, 1, 0],
      max: [2.5, 2.8, 6],
      material: 'container_blue',
      tags: ['truck'],
    };
    const map = single(chassis);
    const built = buildMap({ ...map, brushes: [...map.brushes, load] });
    // The load is a container sitting on the chassis, not a second truck with its own wheels and tarp.
    expect(built.meshes.has('canvas')).toBe(false);
    expect(built.meshes.get('container_blue')!.geometry.boundingBox!.min.y).toBeGreaterThan(0.95);
    // Wheels: only on the chassis, at most 3 cm outside the box.
    const wheels = built.meshes.get(DARK_MATERIAL)!.geometry.boundingBox!;
    expect(wheels.max.y).toBeLessThanOrEqual(1);
    expect(wheels.min.x).toBeGreaterThanOrEqual(-0.031);
    expect(wheels.max.x).toBeLessThanOrEqual(2.531);
  });

  it('cases a doorway and a window in the wall around them', () => {
    const wall = (min: MapBrush['min'], max: MapBrush['max']): MapBrush => ({
      min,
      max,
      material: 'adobe_wall',
      tags: ['wall'],
    });
    const map = single(wall([0, 0, 0], [2, 3.2, 0.4]), {
      brushes: [
        { min: [-20, -1, -20], max: [20, 0, 20], material: 'asphalt', tags: ['floor'] },
        wall([0, 0, 0], [2, 3.2, 0.4]),
        wall([2, 2.4, 0], [3.4, 3.2, 0.4]), // lintel over a door
        wall([3.4, 0, 0], [5, 3.2, 0.4]),
        wall([5, 0, 0], [6.2, 1.1, 0.4]), // sill
        wall([5, 2.1, 0], [6.2, 3.2, 0.4]), // window head
        wall([6.2, 0, 0], [8, 3.2, 0.4]),
      ],
    });
    const built = buildMap(map);
    const doorFrame = built.meshes.get('teal_paint')!.geometry.boundingBox!;
    expect(doorFrame.min.x).toBeGreaterThan(1.8);
    expect(doorFrame.max.x).toBeLessThan(3.6);
    expect(doorFrame.min.y).toBeCloseTo(0);
    // The lining narrows the opening you see by no more than 2 cm a side.
    const windowFrame = built.meshes.get('wood')!.geometry.boundingBox!;
    expect(windowFrame.min.x).toBeGreaterThan(4.8);
    expect(windowFrame.min.y).toBeGreaterThan(1);
    expect(buildMap(map, undefined, { detail: 'low' }).meshes.has('teal_paint')).toBe(false);
    built.dispose();
  });

  it('points a forklift at its forks, and draws the forks as a loaded pallet', () => {
    const body: MapBrush = {
      min: [0, 0, 0],
      max: [1.4, 2.1, 2.6],
      material: 'container_yellow',
      tags: ['cover', 'forklift', 'vehicle'],
    };
    const forks: MapBrush = {
      min: [-1.2, 0, 0.6],
      max: [0, 0.4, 2],
      material: 'rusted_metal',
      tags: ['forklift'],
    };
    expect(styleFor(body)).toBe('forklift');
    const map = single(body);
    const built = buildMap({ ...map, brushes: [...map.brushes, forks] });
    // Steel: the tines (out to the far end of the fork brush) and the mast on the same side of the truck.
    const steel = built.meshes.get('rusted_metal')!.geometry.boundingBox!;
    expect(steel.min.x).toBeLessThan(-1.1);
    expect(steel.min.x).toBeGreaterThanOrEqual(-1.2);
    expect(steel.max.x).toBeLessThanOrEqual(0.13);
    expect(steel.max.y).toBeCloseTo(2.1, 4);
    // The pallet's deck is the top of the fork brush: what you step on is what you see.
    const wood = built.meshes.get('wood')!.geometry.boundingBox!;
    expect(wood.max.y).toBeCloseTo(0.4, 4);
    expect(wood.min.x).toBeGreaterThanOrEqual(-1.2);
    expect(wood.max.x).toBeLessThanOrEqual(0);
    const paint = built.meshes.get('container_yellow')!.geometry.boundingBox!;
    expect(paint.min.x).toBeGreaterThanOrEqual(-1e-4);
    expect(paint.max.x).toBeLessThanOrEqual(1.4);
    expect(paint.max.z).toBeLessThanOrEqual(2.6);
    built.dispose();
  });

  it('faces a truck cab away from its trailer', () => {
    const chassis: MapBrush = {
      min: [0, 0, 0],
      max: [2.5, 1, 6],
      material: 'rusted_metal',
      tags: ['truck'],
    };
    const cab: MapBrush = {
      min: [0.1, 0, 6],
      max: [2.4, 2.5, 8.1],
      material: 'metal',
      tags: ['truck', 'cab'],
    };
    const map = single(chassis);
    const built = buildMap({ ...map, brushes: [...map.brushes, cab] });
    // Bumper and windscreen are on the end away from the trailer.
    const dark = built.meshes.get(DARK_MATERIAL)!.geometry.boundingBox!;
    expect(dark.max.z).toBeCloseTo(8.1, 4);
    const body = built.meshes.get('metal')!.geometry.boundingBox!;
    expect(body.min.z).toBeGreaterThanOrEqual(6 - 1e-4);
    expect(body.max.z).toBeLessThanOrEqual(8.1);
    expect(body.max.y).toBeCloseTo(2.5, 4);
    built.dispose();
  });

  it('plates the side of a ship that faces the map, whichever side that is', () => {
    const bounds = { min: [-20, -1, -20], max: [20, 20, 20] } as MapData['bounds'];
    for (const [x0, face, out] of [
      [-20, -17.5, 1],
      [17.5, 17.5, -1],
    ] as const) {
      const ship: MapBrush = {
        min: [x0, 0, -20],
        max: [x0 + 2.5, 10, 20],
        material: 'ship_hull',
        tags: ['wall', 'perimeter', 'ship'],
      };
      expect(styleFor(ship)).toBe('hull');
      const built = buildMap(single(ship, { bounds }), undefined, NO_SCATTER);
      // The red boot-top is a skin on the inward face, up to 1.3 m.
      const boot = built.meshes.get('rusted_metal')!.geometry.boundingBox!;
      expect(boot.max.y).toBeCloseTo(1.3, 4);
      expect((out > 0 ? boot.max.x : boot.min.x) - face).toBeCloseTo(out * 0.03, 4);
      expect(Math.abs((out > 0 ? boot.min.x : boot.max.x) - face)).toBeLessThan(0.02);
      built.dispose();
    }
  });

  it('keeps bracing above anyone standing on a deck between the posts', () => {
    const post = (x: number, z: number): MapBrush => ({
      min: [x, 0, z],
      max: [x + 0.6, 8.4, z + 0.6],
      material: 'rusted_metal',
      tags: ['crane', 'post', 'scaffold'],
    });
    const map = single(post(0, 0));
    const built = buildMap({
      ...map,
      brushes: [
        ...map.brushes,
        post(9.6, 0),
        post(0, 2.5),
        post(9.6, 2.5),
        { min: [0, 3.2, 0], max: [10.2, 3.5, 3.1], material: 'steel_grating', tags: ['platform'] },
      ],
    });
    const pos = built.meshes.get('rusted_metal')!.geometry.getAttribute('position');
    let braces = 0,
      lowest = Infinity;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getY(i) < 1 || pos.getY(i) > 8.39) continue; // the posts themselves
      braces++;
      lowest = Math.min(lowest, pos.getY(i));
    }
    expect(braces).toBeGreaterThan(0);
    // 2.3 m of headroom over the 3.5 m deck, less half a girt.
    expect(lowest).toBeGreaterThan(5.7);
    built.dispose();
  });

  it('keeps contact shadows on a surface: nothing floats past a ledge', () => {
    for (const map of Object.values(maps)) {
      const built = buildMap(map);
      const ao = built.meshes.get(AO_MATERIAL);
      expect(ao).toBeDefined();
      const solids = new Solids(map.brushes);
      const pos = ao!.geometry.getAttribute('position');
      const col = ao!.geometry.getAttribute('color');
      expect(col.itemSize).toBe(4);
      // Collect offenders and assert once: one expect per vertex is too slow for the bigger maps.
      const floating: string[] = [];
      let minAlpha = Infinity,
        maxAlpha = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        const top = solids.topBelow(pos.getX(i), pos.getZ(i), pos.getY(i));
        if (top === null || Math.abs(pos.getY(i) - top - AO_LIFT) > 1e-4)
          floating.push(`${map.id} at ${pos.getX(i)}, ${pos.getY(i)}, ${pos.getZ(i)}`);
        minAlpha = Math.min(minAlpha, col.getW(i));
        maxAlpha = Math.max(maxAlpha, col.getW(i));
      }
      expect(floating.slice(0, 5)).toEqual([]);
      expect(minAlpha).toBeGreaterThanOrEqual(0);
      expect(maxAlpha).toBeLessThanOrEqual(0.5);
      built.dispose();
    }
  });
});

describe('props', () => {
  it.each(Object.keys(PROP_MODELS))('%s is a real model, not a placeholder cube', (model) => {
    const map = single(
      { min: [5, 0, 5], max: [6, 1, 6], material: 'concrete' },
      { props: [{ model, pos: [0, 0, 0], yaw: 30, collide: 'none' }] },
    );
    const without = buildMap({ ...map, props: [] });
    const built = buildMap(map);
    expect(built.unknownProps).toEqual([]);
    // A cube is 12 triangles.
    expect(built.stats.triangles - without.stats.triangles).toBeGreaterThan(12);
    const def = propDef(model)!;
    const box = new THREE.Box3();
    for (const [name, m] of built.meshes) {
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count * 3; i++) expect(Number.isFinite(pos.array[i])).toBe(true);
      if (name !== 'asphalt' && name !== 'concrete' && name !== AO_MATERIAL)
        box.union(m.geometry.boundingBox!);
    }
    // The declared height (used by the placement checks below) covers the model.
    if (!box.isEmpty()) expect(box.max.y).toBeLessThanOrEqual(def.height + 0.05);
    built.dispose();
  });

  it('draws an unknown model as a small crate and reports it', () => {
    const map = single(
      { min: [5, 0, 5], max: [6, 1, 6], material: 'concrete' },
      { props: [{ model: 'no_such_model', pos: [0, 0, 0], yaw: 0, collide: 'none' }] },
    );
    const built = buildMap(map);
    expect(built.unknownProps).toEqual(['no_such_model']);
    expect(built.meshes.has('wood_crate')).toBe(true);
    built.dispose();
  });

  it('knows every model the shipped maps place', () => {
    for (const map of Object.values(maps)) expect(buildMap(map).unknownProps, map.id).toEqual([]);
  });

  it('scales a prop and lays a floor patch at the size its scale gives', () => {
    const map = single(
      { min: [5, 0, 5], max: [6, 1, 6], material: 'concrete' },
      {
        props: [
          {
            model: 'patch:concrete_wet',
            pos: [-4, 0, 2],
            yaw: 0,
            collide: 'none',
            scale: [6, 1, 4],
          },
        ],
      },
    );
    const bb = buildMap(map).meshes.get('concrete_wet')!.geometry.boundingBox!;
    expect([bb.min.x, bb.max.x, bb.min.z, bb.max.z].map((v) => +v.toFixed(3))).toEqual([
      -7, -1, 0, 4,
    ]);
    expect(bb.max.y).toBeLessThanOrEqual(0.02 + 1e-6);
  });

  it('lets a fitted prop draw in place of its brush (water tank on the tower)', () => {
    const tank = desert.props.find((p) => p.model === 'water_tank')!;
    const brush = desert.brushes.find(
      (b) => b.min[1] === tank.pos[1] && (b.min[0] + b.max[0]) / 2 === tank.pos[0],
    )!;
    expect(brush).toBeDefined();
    const built = buildMap(single(brush, { props: [tank] }), undefined, NO_SCATTER);
    const box = boundsOf(built, ['asphalt']);
    // Round tank inscribed in the square box; only its cone roof rises above (out of reach).
    expect(box.min.x).toBeGreaterThanOrEqual(brush.min[0] - 0.03);
    expect(box.max.x).toBeLessThanOrEqual(brush.max[0] + 0.03);
    expect(box.max.y).toBeGreaterThan(brush.max[1]);
    expect(box.max.y).toBeLessThan(brush.max[1] + 0.5);
  });
});

describe.each([
  ['desert-outpost', 10],
  ['downtown-crossroads', 12.5],
  ['drydock', 10.5],
] as const)('%s decoration', (id, maxHeight) => {
  const map = maps[id];
  const inBounds = (p: MapProp) =>
    p.pos[0] >= map.bounds.min[0] &&
    p.pos[0] <= map.bounds.max[0] &&
    p.pos[2] >= map.bounds.min[2] &&
    p.pos[2] <= map.bounds.max[2];
  const scaleOf = (p: MapProp): [number, number, number] =>
    typeof p.scale === 'number' ? [p.scale, p.scale, p.scale] : (p.scale ?? [1, 1, 1]);
  /** Horizontal distance from a point to a brush's footprint. */
  const gap = (b: MapBrush, x: number, z: number) =>
    Math.hypot(Math.max(b.min[0] - x, 0, x - b.max[0]), Math.max(b.min[2] - z, 0, z - b.max[2]));
  const isFloor = (b: MapBrush) => !!b.tags?.includes('floor');

  it('keeps props that have a footprint against a wall, on a machine, or above head height', () => {
    // Props never collide (D60). Low litter (up to 0.3 m) and thin masts are fine anywhere; anything
    // you could mistake for cover must sit where nobody walks.
    for (const p of map.props.filter(inBounds)) {
      const def = propDef(p.model)!;
      const s = scaleOf(p);
      const height = def.height * s[1];
      const radius = def.solidRadius * Math.max(s[0], s[2]);
      if (height <= 0.3 || radius <= 0.12) continue;
      const [x, y, z] = p.pos;
      const standsOn = map.brushes.some(
        (b) =>
          !isFloor(b) &&
          !b.tags?.includes('platform') &&
          Math.abs(b.max[1] - y) < 0.01 &&
          gap(b, x, z) === 0,
      );
      const hugs = map.brushes.some(
        (b) =>
          !isFloor(b) &&
          b.min[1] <= y + 0.1 &&
          b.max[1] >= y + Math.min(height, 1) &&
          gap(b, x, z) <= radius + 0.25,
      );
      const fitted = map.brushes.some(
        (b) => def.fits && Math.abs(b.min[1] - y) < 0.01 && gap(b, x, z) === 0,
      );
      expect(standsOn || hugs || fitted, `${p.model} at ${p.pos.join(', ')}`).toBe(true);
    }
  });

  it('keeps every prop taller than a step clear of the spawn points', () => {
    for (const p of map.props.filter(inBounds)) {
      const def = propDef(p.model)!;
      const s = scaleOf(p);
      if (def.height * s[1] <= 0.3) continue;
      const reach = def.solidRadius * Math.max(s[0], s[2]) + 1.5;
      for (const sp of map.spawns) {
        if (Math.abs(sp.pos[1] - p.pos[1]) > 2.2) continue; // another floor
        expect(
          Math.hypot(sp.pos[0] - p.pos[0], sp.pos[2] - p.pos[2]),
          `${p.model} at ${p.pos.join(', ')}`,
        ).toBeGreaterThan(reach);
      }
    }
  });

  it('stands every prop on a surface, and buries none in a brush', () => {
    const solids = new Solids(map.brushes);
    for (const p of map.props.filter(inBounds)) {
      const def = propDef(p.model)!;
      const [x, y, z] = p.pos;
      const where = `${p.model} at ${p.pos.join(', ')}`;
      if (def.fits && map.brushes.some((b) => Math.abs(b.min[1] - y) < 0.01 && gap(b, x, z) === 0))
        continue;
      if (p.model === 'wall_lamp' || p.model === 'mooring_line') continue; // mounted, not standing
      expect(solids.topBelow(x, z, y + 0.005), where).toBeCloseTo(y, 2);
      // Paint and floor finishes may run under things; anything with a body may not sit inside one.
      const s = scaleOf(p);
      if (def.height * s[1] > 0.05) expect(solids.inside(x, y + 0.06, z), where).toBe(false);
    }
  });

  it('mounts wall lamps on a wall, above head height', () => {
    const lamps = map.props.filter((p) => p.model === 'wall_lamp');
    for (const p of lamps) {
      const [x, y, z] = p.pos;
      const floor = new Solids(map.brushes.filter(isFloor)).topBelow(x, z, y) ?? 0;
      expect(y - floor, `lamp at ${p.pos.join(', ')}`).toBeGreaterThanOrEqual(2.4);
      expect(
        map.brushes.some((b) => gap(b, x, z) < 0.05 && b.min[1] <= y - 0.1 && b.max[1] >= y + 0.1),
        `lamp at ${p.pos.join(', ')}`,
      ).toBe(true);
    }
  });

  it('keeps the skyline out of the shadow fit and the playable AABB', () => {
    const built = buildMap(map);
    const backdrop = [...built.meshes].filter(([k]) => k.startsWith(BACKDROP_PREFIX));
    expect(backdrop.length).toBeGreaterThan(0);
    for (const [, m] of backdrop) {
      expect(m.castShadow).toBe(false);
      // Entirely outside the walls.
      const bb = m.geometry.boundingBox!;
      const inside = new THREE.Box3(
        new THREE.Vector3(map.bounds.min[0] + 1, -100, map.bounds.min[2] + 1),
        new THREE.Vector3(map.bounds.max[0] - 1, 100, map.bounds.max[2] - 1),
      );
      const pos = m.geometry.getAttribute('position');
      const v = new THREE.Vector3();
      let intruding = 0;
      for (let i = 0; i < pos.count; i++)
        if (inside.containsPoint(v.fromBufferAttribute(pos, i))) intruding++;
      expect(intruding).toBe(0);
      expect(bb.isEmpty()).toBe(false);
    }
    // Only trim (and the desert's cliff crest) reaches past the declared bounds; nothing in play is
    // tall enough to stretch the sun's shadow camera.
    expect(built.aabb.min.x).toBeGreaterThan(map.bounds.min[0] - 2);
    expect(built.aabb.max.x).toBeLessThan(map.bounds.max[0] + 0.1);
    expect(built.aabb.min.z).toBeGreaterThan(map.bounds.min[2] - 0.1);
    expect(built.aabb.max.z).toBeLessThan(map.bounds.max[2] + 0.1);
    expect(built.aabb.max.y).toBeLessThan(maxHeight);
    built.dispose();
  });
});

describe('budgets (doc 12: 250 draw calls, 500k triangles)', () => {
  it.each(Object.keys(maps))('%s stays far inside them at both detail levels', (id) => {
    const map = maps[id as keyof typeof maps];
    const full = buildMap(map);
    const low = buildMap(map, undefined, { detail: 'low' });
    // The whole map, even if all of it were on screen. The shadow pass draws the playable meshes a
    // second time (the backdrop casts nothing), so draw calls stay under 60.
    expect(full.stats.triangles).toBeLessThan(70_000);
    expect(full.stats.drawCalls).toBeLessThanOrEqual(32);
    expect(
      [...full.meshes.keys()].filter((k) => !k.startsWith(BACKDROP_PREFIX)).length,
    ).toBeLessThan(26);
    expect(low.stats.triangles).toBeLessThan(full.stats.triangles);
    expect(low.stats.drawCalls).toBeLessThanOrEqual(full.stats.drawCalls);
    expect(triangles(full, (n) => !n.startsWith(BACKDROP_PREFIX))).toBeGreaterThan(0);
    for (const built of [full, low])
      for (const [name, m] of built.meshes) {
        for (const attr of ['position', 'normal', 'uv', 'color']) {
          const a = m.geometry.getAttribute(attr);
          expect(a, `${name} ${attr}`).toBeDefined();
          for (let i = 0; i < a.array.length; i++)
            if (!Number.isFinite(a.array[i])) throw new Error(`${id} ${name}: ${attr} has a NaN`);
        }
        // Baked shading only ever darkens or lightly tints; it never blows a material out.
        const col = m.geometry.getAttribute('color');
        let brightest = 0;
        for (let i = 0; i < col.count; i++) brightest = Math.max(brightest, col.getX(i));
        expect(brightest).toBeLessThanOrEqual(1.25);
        const nrm = m.geometry.getAttribute('normal');
        const n = new THREE.Vector3();
        let worst = 0;
        for (let i = 0; i < nrm.count; i++)
          worst = Math.max(worst, Math.abs(n.fromBufferAttribute(nrm, i).length() - 1));
        expect(worst).toBeLessThan(1e-3);
      }
    full.dispose();
    low.dispose();
  });
});
