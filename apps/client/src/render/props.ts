// Procedural models for map props (track I2). Each builder draws in local space: origin at the prop's
// `pos`, +y up, +x "forward"; the map builder applies yaw, scale and position. Geometry is merged into
// the same per-material meshes as the brushes, so a prop costs triangles but no draw calls.
//
// Props never collide (D60), so a prop inside the play area must not look like cover you can't use:
// `PropDef.solidRadius` is the radius of whatever a player could walk into below head height, and the
// tests require anything with a real footprint to hug a wall or be low enough to step over.
import type { GeometryBuilder } from './geometryBuilder';
import {
  AO_LIFT,
  AO_MATERIAL,
  DARK_MATERIAL,
  chamferLoop,
  drum,
  hash01,
  prism,
  shadedBox,
} from './mapDetail';
import type { DetailCtx, V3 } from './mapDetail';

type XZ = readonly [number, number];

export interface PropFit {
  /** Size of the brush the prop stands in for (width x, height, depth z). */
  size: V3;
  material: string;
}

export interface PropDef {
  /** Unscaled height in meters. */
  height: number;
  /** Unscaled radius of the part below 2 m that a player could walk into (0 for wall-mounted or flat). */
  solidRadius: number;
  /** May replace the drawing of a brush it is placed in (the brush stays the collision). */
  fits?: boolean;
  build(ctx: DetailCtx, seed: number, fit?: PropFit): void;
}

const tint = (g: GeometryBuilder, k: number, c: V3 = [1, 1, 1]) => {
  g.tint = [c[0] * k, c[1] * k, c[2] * k];
};

/** Irregular convex outline around the origin (winding as `rectLoop`). */
function blobLoop(n: number, rx: number, rz: number, seed: number, rough: number): XZ[] {
  return Array.from({ length: n }, (_, i) => {
    const t = -((i + 0.5 * hash01(seed, i, 1)) / n) * Math.PI * 2;
    const k = 1 - rough * hash01(seed, i, 2);
    return [Math.cos(t) * rx * k, Math.sin(t) * rz * k] as XZ;
  });
}

const scaleLoop = (loop: readonly XZ[], k: number): XZ[] => loop.map((p) => [p[0] * k, p[1] * k]);

/** A tyre lying flat: tread, flat sidewall ring on top, and the inside of the hole. */
function tyre(g: GeometryBuilder, x: number, y: number, z: number, ro = 0.36, w = 0.22): void {
  const ri = ro * 0.55;
  const n = 12;
  g.cylinder([x, y, z], [x, y + w, z], ro, ro, n, false, false);
  for (let i = 0; i < n; i++) {
    // Decreasing angle = counter-clockwise seen from above (see rectLoop).
    const a = -(i / n) * Math.PI * 2,
      b = -((i + 1) / n) * Math.PI * 2;
    const p = (t: number, r: number, yy: number): V3 => [
      x + Math.cos(t) * r,
      yy,
      z + Math.sin(t) * r,
    ];
    g.polygon([p(a, ro, y + w), p(b, ro, y + w), p(b, ri, y + w), p(a, ri, y + w)]);
    g.polygon([p(a, ri, y + w), p(b, ri, y + w), p(b, ri, y), p(a, ri, y)], [1, 1, 0.5, 0.5]);
  }
}

function barrel(material: string): PropDef {
  return {
    height: 0.88,
    solidRadius: 0.29,
    build(ctx, seed) {
      const g = ctx.get(material);
      tint(g, 0.85 + 0.25 * hash01(seed, 1));
      drum(g, 0, 0, 0, 0.29, 0.88);
      tint(g, 1);
      ctx.blob(0, 0, 0, 0.55, 0.4);
    },
  };
}

const pumpjack: PropDef = {
  height: 2.2,
  solidRadius: 1.5,
  build(ctx, seed) {
    const g = ctx.get('rusted_metal');
    const accent = ctx.get('teal_paint');
    tint(g, 0.9 + 0.15 * hash01(seed, 1));
    for (const z of [-0.35, 0.35]) {
      g.beam([-1.45, 0.06, z], [1.2, 0.06, z], 0.12); // skid
      // Samson post: an A-frame on each side up to the saddle bearing.
      g.beam([-0.4, 0.1, z], [0.1, 1.75, z * 0.3], 0.09);
      g.beam([0.6, 0.1, z], [0.1, 1.75, z * 0.3], 0.09);
      // Crank discs with their counterweights, and the pitman arms up to the beam's tail.
      g.cylinder([-0.85, 0.75, z * 0.75], [-0.85, 0.75, z * 1.15], 0.42, 0.42, 12);
      g.beam([-0.6, 0.95, z], [-1.08, 2.02, z * 0.4], 0.05);
    }
    g.beam([-0.4, 0.1, 0.35], [-0.4, 0.1, -0.35], 0.09);
    g.beam([0.6, 0.1, 0.35], [0.6, 0.1, -0.35], 0.09);
    shadedBox(g, [-1.15, 0.1, -0.22], [-0.55, 0.8, 0.22], { base: 0.7 }); // gearbox
    g.beam([-1.15, 2.05, 0], [1.25, 1.55, 0], 0.17); // walking beam, nodding forward
    g.beam([1.42, 0.3, 0], [1.42, 1.05, 0], 0.03); // polished rod
    g.cylinder([1.42, 0, 0], [1.42, 0.34, 0], 0.09, 0.07, 8);
    tint(g, 1);
    accent.beam([1.4, 1.0, 0], [1.28, 1.95, 0], 0.24); // horsehead
    shadedBox(accent, [-1.45, 0.12, -0.2], [-1.2, 0.5, 0.2], { base: 0.7 }); // motor
  },
};

const waterTank: PropDef = {
  height: 2.4,
  solidRadius: 1.1,
  fits: true,
  build(ctx, _seed, fit) {
    const [w, h, d] = fit?.size ?? [2.2, 2.1, 2.2];
    const r = Math.min(w, d) / 2;
    const g = ctx.get(fit?.material ?? 'rusted_metal');
    g.cylinder([0, 0, 0], [0, h, 0], r, r, 16, false, false);
    g.cylinder([0, h, 0], [0, h + 0.32, 0], r, r * 0.12, 16, false, true);
    tint(g, 0.75);
    for (const f of [0.08, 0.5, 0.92])
      g.cylinder([0, h * f - 0.03, 0], [0, h * f + 0.03, 0], r + 0.018, r + 0.018, 16);
    tint(g, 1);
    const band = ctx.get('teal_paint');
    band.cylinder([0, h * 0.62, 0], [0, h * 0.8, 0], r + 0.02, r + 0.02, 16, true, true);
  },
};

const storageTank: PropDef = {
  height: 9.6,
  solidRadius: 5,
  build(ctx, seed) {
    const g = ctx.get('rusted_metal');
    const k = 0.95 + 0.25 * hash01(seed, 1);
    tint(g, k);
    g.cylinder([0, -1, 0], [0, 9, 0], 5, 5, 20, false, false);
    g.cylinder([0, 9, 0], [0, 9.6, 0], 5, 0.4, 20, false, true);
    tint(g, k * 0.72);
    for (const y of [3, 6, 8.9]) g.cylinder([0, y - 0.09, 0], [0, y + 0.09, 0], 5.1, 5.1, 20);
    tint(g, 1);
    ctx.get('teal_paint').cylinder([0, 7, 0], [0, 8, 0], 5.06, 5.06, 20, true, true);
  },
};

/** Oil derrick: a tapering lattice tower with a crown block. */
const derrick: PropDef = {
  height: 26,
  solidRadius: 3.2,
  build(ctx) {
    const g = ctx.get('rusted_metal');
    const H = 24;
    const half = (y: number) => 3.2 + (0.7 - 3.2) * (y / H);
    const corner = (y: number, q: number): V3 => {
      const s = half(y);
      return [q === 0 || q === 3 ? s : -s, y, q < 2 ? s : -s];
    };
    tint(g, 0.9);
    for (let q = 0; q < 4; q++) g.beam(corner(0, q), corner(H, q), 0.26);
    const levels = 7;
    for (let l = 0; l < levels; l++) {
      const ya = (H * l) / levels,
        yb = (H * (l + 1)) / levels;
      for (let q = 0; q < 4; q++) {
        const r = (q + 1) % 4;
        g.beam(corner(yb, q), corner(yb, r), 0.2);
        g.beam(corner(ya, q), corner(yb, r), 0.16);
        if (ctx.detail === 'full') g.beam(corner(ya, r), corner(yb, q), 0.16);
      }
    }
    tint(g, 0.75);
    shadedBox(g, [-1, H, -1], [1, H + 0.5, 1]);
    g.beam([0, H + 0.5, 0], [0, H + 2, 0], 0.14);
    tint(g, 1);
  },
};

/** Distant butte: a talus slope, a cliff band and sometimes a second, smaller cap. */
const mesa: PropDef = {
  height: 18,
  solidRadius: 15,
  build(ctx, seed) {
    const rockG = ctx.get('rock');
    const sand = ctx.get('sand');
    const base = blobLoop(11, 15, 15, seed, 0.22);
    const k = 0.85 + 0.2 * hash01(seed, 5);
    tint(sand, 0.92);
    prism(sand, base, -3, 6.5, {
      topLoop: scaleLoop(base, 0.7),
      skipTop: true,
      skipBottom: true,
      base: 0.8,
    });
    tint(sand, 1);
    tint(rockG, k);
    prism(rockG, scaleLoop(base, 0.7), 6.5, 18, {
      topLoop: scaleLoop(base, 0.62),
      skipBottom: true,
      base: 0.7,
    });
    if (hash01(seed, 6) > 0.45) {
      const cap = blobLoop(8, 5.5, 4.5, seed + 1, 0.25).map(
        (p) => [p[0] + 2 - 4 * hash01(seed, 7), p[1] + 1.5] as XZ,
      );
      tint(rockG, k * 0.92);
      prism(rockG, cap, 18, 23, { topLoop: scaleLoop(cap, 0.85), skipBottom: true, base: 0.75 });
    }
    tint(rockG, 1);
  },
};

const antenna: PropDef = {
  height: 5.2,
  solidRadius: 0.05,
  build(ctx) {
    const g = ctx.get('metal');
    shadedBox(g, [-0.12, 0, -0.12], [0.12, 0.06, 0.12], { skipBottom: true });
    g.beam([0, 0, 0], [0, 5.2, 0], 0.06);
    for (const [y, w] of [
      [4.9, 0.5],
      [4.5, 0.65],
      [4.1, 0.8],
    ] as const)
      g.beam([0, y, -w], [0, y, w], 0.04);
    g.beam([0, 4.0, 0], [0.55, 4.0, 0], 0.04);
    g.beam([0, 5.0, 0], [0.55, 5.0, 0], 0.04);
  },
};

const utilityPole: PropDef = {
  height: 9.2,
  solidRadius: 0.12,
  build(ctx) {
    const g = ctx.get('wood');
    tint(g, 0.7);
    g.cylinder([0, -0.5, 0], [0, 9.2, 0], 0.13, 0.09, 8);
    g.beam([0, 8.5, -1.2], [0, 8.5, 1.2], 0.12);
    g.beam([0, 7.7, 0], [0, 8.45, -0.8], 0.05);
    g.beam([0, 7.7, 0], [0, 8.45, 0.8], 0.05);
    tint(g, 1);
    const cap = ctx.get(DARK_MATERIAL);
    for (const z of [-1.05, -0.4, 0.4, 1.05])
      cap.cylinder([0, 8.56, z], [0, 8.74, z], 0.05, 0.035, 6);
    ctx.blob(0, 0, 0, 0.3, 0.35);
  },
};

const pallet: PropDef = {
  height: 0.14,
  solidRadius: 0,
  build(ctx, seed) {
    const g = ctx.get('wood');
    tint(g, 0.75);
    for (const z of [-0.45, 0, 0.45])
      shadedBox(g, [-0.6, 0, z - 0.05], [0.6, 0.1, z + 0.05], { skipBottom: true });
    for (let k = 0; k < 5; k++) {
      const x = -0.6 + 0.07 + (k * (1.2 - 0.14)) / 4;
      tint(g, 0.8 + 0.25 * hash01(seed, k));
      shadedBox(g, [x - 0.07, 0.1, -0.5], [x + 0.07, 0.125, 0.5]);
    }
    tint(g, 1);
    ctx.blob(0, 0, 0, 0.85, 0.3);
  },
};

const tyreProp: PropDef = {
  height: 0.22,
  solidRadius: 0,
  build(ctx) {
    tyre(ctx.get(DARK_MATERIAL), 0, 0, 0);
    ctx.blob(0, 0, 0, 0.55, 0.35);
  },
};

const tyreStack: PropDef = {
  height: 0.66,
  solidRadius: 0.36,
  build(ctx, seed) {
    const g = ctx.get(DARK_MATERIAL);
    for (let k = 0; k < 3; k++)
      tyre(g, 0.05 * (hash01(seed, k, 1) - 0.5), 0.22 * k, 0.05 * (hash01(seed, k, 2) - 0.5));
    ctx.blob(0, 0, 0, 0.6, 0.4);
  },
};

const planks: PropDef = {
  height: 0.12,
  solidRadius: 0,
  build(ctx, seed) {
    const g = ctx.get('wood');
    for (let k = 0; k < 4; k++) {
      tint(g, 0.75 + 0.3 * hash01(seed, k));
      g.orientedBox(
        [0.15 * (hash01(seed, k, 1) - 0.5), k < 3 ? 0 : 0.04, -0.3 + 0.2 * k],
        [2.2, 0.04, 0.17],
        0.25 * (hash01(seed, k, 2) - 0.5),
      );
    }
    tint(g, 1);
    ctx.blob(0, 0, 0, 1.0, 0.22);
  },
};

const rubble: PropDef = {
  height: 0.22,
  solidRadius: 0,
  build(ctx, seed) {
    const g = ctx.get('rock');
    for (let k = 0; k < 6; k++) {
      const r = (s: number) => hash01(seed, k, s);
      const x = (r(1) - 0.5) * 1.6,
        z = (r(2) - 0.5) * 1.6;
      const w = 0.12 + 0.2 * r(3),
        d = 0.12 + 0.2 * r(4),
        h = 0.07 + 0.15 * r(5);
      const c = [0, 1, 2, 3].map((q) => Math.min(w, d) * (0.3 + 0.4 * r(6 + q)));
      tint(g, 0.8 + 0.25 * r(10));
      prism(g, chamferLoop(x - w, z - d, x + w, z + d, c), 0, h, {
        topLoop: chamferLoop(
          x - w * 0.6,
          z - d * 0.6,
          x + w * 0.6,
          z + d * 0.6,
          c.map((v) => v * 0.6),
        ),
        skipBottom: true,
        base: 0.7,
      });
      ctx.blob(x, 0, z, Math.max(w, d) + 0.15, 0.3);
    }
    tint(g, 1);
  },
};

/** One filled sack, lying along x. */
function sack(g: GeometryBuilder, x: number, y: number, z: number, yaw: number, k: number): void {
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  const at = (lx: number, lz: number): XZ => [x + lx * c + lz * s, z - lx * s + lz * c];
  const loop = (hx: number, hz: number): XZ[] => [
    at(hx, hz),
    at(hx, -hz),
    at(-hx, -hz),
    at(-hx, hz),
  ];
  tint(g, k, [0.86, 0.8, 0.68]);
  prism(g, loop(0.3, 0.17), y, y + 0.1, { skipBottom: true, skipTop: true, base: 0.75 });
  prism(g, loop(0.3, 0.17), y + 0.1, y + 0.19, { topLoop: loop(0.22, 0.1), skipBottom: true });
}

const sandbags: PropDef = {
  height: 0.38,
  solidRadius: 0.5,
  build(ctx, seed) {
    const g = ctx.get('canvas');
    for (let k = 0; k < 3; k++)
      sack(
        g,
        -0.62 + 0.62 * k,
        0,
        0,
        0.12 * (hash01(seed, k) - 0.5),
        0.7 + 0.2 * hash01(seed, k, 1),
      );
    for (let k = 0; k < 2; k++)
      sack(
        g,
        -0.31 + 0.62 * k,
        0.18,
        0,
        0.15 * (hash01(seed, k, 2) - 0.5),
        0.7 + 0.2 * hash01(seed, k, 3),
      );
    tint(g, 1);
    ctx.blob(0, 0, 0, 1.1, 0.35);
  },
};

const oilStain: PropDef = {
  height: 0,
  solidRadius: 0,
  build(ctx, seed) {
    ctx.blob(0, 0, 0, 0.9, 0.5);
    ctx.blob(0.5 * (hash01(seed, 1) - 0.5), 0, 0.5 * (hash01(seed, 2) - 0.5), 0.55, 0.45);
    ctx.blob(0.9 * (hash01(seed, 3) - 0.5), 0, 0.9 * (hash01(seed, 4) - 0.5), 0.3, 0.4);
  },
};

/** Mounted on a wall at `pos`, with +x pointing away from the wall. */
const wallLamp: PropDef = {
  height: 0.25,
  solidRadius: 0,
  build(ctx) {
    const g = ctx.get('metal');
    shadedBox(g, [0, -0.08, -0.06], [0.02, 0.08, 0.06]);
    g.beam([0, 0, 0], [0.34, 0.1, 0], 0.03);
    g.cylinder([0.34, 0.12, 0], [0.34, 0, 0], 0.03, 0.15, 10, true, false);
    ctx.get(DARK_MATERIAL).cylinder([0.34, 0.0, 0], [0.34, -0.02, 0], 0.13, 0.13, 10);
  },
};

const jerrycan: PropDef = {
  height: 0.46,
  solidRadius: 0.18,
  build(ctx) {
    const g = ctx.get('teal_paint');
    tint(g, 0.8);
    shadedBox(g, [-0.17, 0, -0.08], [0.17, 0.4, 0.08], { skipBottom: true, base: 0.7 });
    tint(g, 1);
    const cap = ctx.get(DARK_MATERIAL);
    cap.beam([-0.1, 0.44, 0], [0.06, 0.44, 0], 0.03);
    cap.cylinder([0.12, 0.4, 0], [0.12, 0.46, 0], 0.03, 0.03, 6);
    ctx.blob(0, 0, 0, 0.32, 0.35);
  },
};

const bollard: PropDef = {
  height: 0.9,
  solidRadius: 0.12,
  build(ctx) {
    const g = ctx.get('concrete');
    g.cylinder([0, 0, 0], [0, 0.82, 0], 0.12, 0.11, 10, false, false);
    g.cylinder([0, 0.82, 0], [0, 0.9, 0], 0.11, 0.06, 10, false, true);
    ctx.blob(0, 0, 0, 0.3, 0.35);
  },
};

const trafficCone: PropDef = {
  height: 0.6,
  solidRadius: 0.1,
  build(ctx) {
    const g = ctx.get('barrier_orange');
    shadedBox(g, [-0.19, 0, -0.19], [0.19, 0.03, 0.19], { skipBottom: true });
    g.cylinder([0, 0.03, 0], [0, 0.6, 0], 0.14, 0.03, 10, false, true);
    ctx.blob(0, 0, 0, 0.3, 0.3);
  },
};

const jerseyBarrier: PropDef = {
  height: 0.8,
  solidRadius: 1,
  build(ctx) {
    const g = ctx.get('concrete');
    const loop = (hz: number): XZ[] => [
      [1, hz],
      [1, -hz],
      [-1, -hz],
      [-1, hz],
    ];
    prism(g, loop(0.3), 0, 0.2, { skipBottom: true, skipTop: true, base: 0.7 });
    prism(g, loop(0.3), 0.2, 0.8, { topLoop: loop(0.1), skipBottom: true });
    ctx.blob(0, 0, 0, 1.2, 0.35);
  },
};

const streetLamp: PropDef = {
  height: 6.2,
  solidRadius: 0.09,
  build(ctx) {
    const g = ctx.get('metal');
    g.cylinder([0, 0, 0], [0, 0.5, 0], 0.11, 0.09, 8, false, false);
    g.cylinder([0, 0.5, 0], [0, 6, 0], 0.07, 0.05, 8, false, false);
    g.beam([0, 6, 0], [1.2, 6.15, 0], 0.07);
    shadedBox(g, [0.9, 6.02, -0.12], [1.5, 6.12, 0.12]);
    ctx.get(DARK_MATERIAL).polygon([
      [0.95, 6.015, -0.09],
      [1.45, 6.015, -0.09],
      [1.45, 6.015, 0.09],
      [0.95, 6.015, 0.09],
    ]);
    ctx.blob(0, 0, 0, 0.3, 0.35);
  },
};

/** Stand-in for a model name this file doesn't know: a small framed crate, never a bare cube. */
const fallbackCrate: PropDef = {
  height: 0.7,
  solidRadius: 0.4,
  build(ctx) {
    const g = ctx.get('wood_crate');
    g.uvOrigin = [0, 0, 0];
    shadedBox(g, [-0.35, 0, -0.35], [0.35, 0.7, 0.35], { skipBottom: true, base: 0.75 });
    const f = ctx.get('wood');
    tint(f, 0.65);
    for (const x of [-0.37, 0.31])
      for (const z of [-0.37, 0.31])
        shadedBox(f, [x, 0, z], [x + 0.06, 0.715, z + 0.06], { skipBottom: true });
    tint(f, 1);
    ctx.blob(0, 0, 0, 0.7, 0.4);
  },
};

export const PROP_MODELS: Record<string, PropDef> = {
  barrel: barrel('rusted_metal'),
  barrel_teal: barrel('teal_paint'),
  pumpjack,
  water_tank: waterTank,
  storage_tank: storageTank,
  derrick,
  mesa,
  antenna,
  utility_pole: utilityPole,
  pallet,
  tyre: tyreProp,
  tyre_stack: tyreStack,
  planks,
  rubble,
  sandbags,
  oil_stain: oilStain,
  wall_lamp: wallLamp,
  jerrycan,
  bollard,
  traffic_cone: trafficCone,
  jersey_barrier: jerseyBarrier,
  street_lamp: streetLamp,
  crate: fallbackCrate,
};

export const FALLBACK_PROP = fallbackCrate;

/** Model-name prefix for a flat ground overlay: `patch:<material>`, sized by the prop's scale (x by z meters). */
export const PATCH_PREFIX = 'patch:';

/**
 * A floor finish laid 2 cm over the ground (a concrete slab inside a building, packed earth, an
 * apron). Render-only, like every prop: the brush underneath is still the floor you stand on.
 */
function patch(material: string): PropDef {
  return {
    height: 0.02,
    solidRadius: 0,
    build(ctx, seed) {
      const g = ctx.get(material);
      const n = 8;
      const shade = (i: number, j: number) => 0.84 + 0.16 * hash01(seed, i, j);
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          const xa = i / n - 0.5,
            xb = (i + 1) / n - 0.5,
            za = j / n - 0.5,
            zb = (j + 1) / n - 0.5;
          g.polygon(
            [
              [xa, 0.02, za],
              [xa, 0.02, zb],
              [xb, 0.02, zb],
              [xb, 0.02, za],
            ],
            [shade(i, j), shade(i, j + 1), shade(i + 1, j + 1), shade(i + 1, j)],
          );
        }
    },
  };
}

/** Two soft tyre ruts along local x; scale.x is the length in meters. */
const tracks: PropDef = {
  height: 0,
  solidRadius: 0,
  build(ctx) {
    const g = ctx.get(AO_MATERIAL);
    const n = 6;
    // Fade in and out along the length, and from the middle of each rut to its edges.
    const a = (x: number) => 0.16 * Math.min(1, (0.5 - Math.abs(x)) * 5);
    for (const z of [-0.8, 0.8])
      for (let i = 0; i < n; i++) {
        const xa = i / n - 0.5,
          xb = (i + 1) / n - 0.5;
        g.polygon(
          [
            [xa, AO_LIFT, z - 0.3],
            [xa, AO_LIFT, z],
            [xb, AO_LIFT, z],
            [xb, AO_LIFT, z - 0.3],
          ],
          undefined,
          [0, a(xa), a(xb), 0],
        );
        g.polygon(
          [
            [xa, AO_LIFT, z],
            [xa, AO_LIFT, z + 0.3],
            [xb, AO_LIFT, z + 0.3],
            [xb, AO_LIFT, z],
          ],
          undefined,
          [a(xa), 0, 0, a(xb)],
        );
      }
  },
};

export function propDef(model: string): PropDef | undefined {
  if (model === 'tracks') return tracks;
  if (model.startsWith(PATCH_PREFIX) && model.length > PATCH_PREFIX.length)
    return patch(model.slice(PATCH_PREFIX.length));
  return Object.prototype.hasOwnProperty.call(PROP_MODELS, model) ? PROP_MODELS[model] : undefined;
}
