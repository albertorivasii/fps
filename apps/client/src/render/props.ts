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
    // Warm, darker red-brown like the HDRI's hills behind them: pale mesas read as flat cut-outs.
    const warm: V3 = [1.05, 0.78, 0.6];
    tint(sand, 0.7, warm);
    prism(sand, base, -3, 6.5, {
      topLoop: scaleLoop(base, 0.7),
      skipTop: true,
      skipBottom: true,
      base: 0.8,
    });
    tint(sand, 1);
    tint(rockG, k * 0.95, warm);
    prism(rockG, scaleLoop(base, 0.7), 6.5, 18, {
      topLoop: scaleLoop(base, 0.62),
      skipBottom: true,
      base: 0.7,
    });
    if (hash01(seed, 6) > 0.45) {
      const cap = blobLoop(8, 5.5, 4.5, seed + 1, 0.25).map(
        (p) => [p[0] + 2 - 4 * hash01(seed, 7), p[1] + 1.5] as XZ,
      );
      tint(rockG, k * 0.88, warm);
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

// ---------- street furniture and litter ----------

const bin: PropDef = {
  height: 0.95,
  solidRadius: 0.24,
  build(ctx, seed) {
    const g = ctx.get('metal');
    tint(g, 0.85 + 0.2 * hash01(seed, 1), [0.5, 0.74, 0.56]);
    g.cylinder([0, 0, 0], [0, 0.78, 0], 0.22, 0.24, 10, false, false);
    g.cylinder([0, 0.86, 0], [0, 0.95, 0], 0.25, 0.12, 10, true, true);
    tint(g, 1);
    ctx.get(DARK_MATERIAL).cylinder([0, 0.78, 0], [0, 0.86, 0], 0.2, 0.2, 10, false, false);
    ctx.blob(0, 0, 0, 0.45, 0.4);
  },
};

/** Scraps of paper and a can: flat, so it can lie anywhere. */
const litter: PropDef = {
  height: 0.08,
  solidRadius: 0,
  build(ctx, seed) {
    const g = ctx.get('plaster');
    for (let k = 0; k < 7; k++) {
      const r = (s: number) => hash01(seed, k, s);
      const cx = 1.5 * (r(1) - 0.5),
        cz = 1.5 * (r(2) - 0.5);
      const a = 0.08 + 0.1 * r(3),
        b = 0.06 + 0.07 * r(4);
      const c = Math.cos(r(5) * 6.28),
        s = Math.sin(r(5) * 6.28);
      const y = 0.021 + 0.001 * k;
      const p = (u: number, v: number): V3 => [cx + u * c + v * s, y, cz - u * s + v * c];
      tint(g, 0.55 + 0.4 * r(6), [1, 0.94, 0.82]);
      g.polygon([p(-a, -b), p(-a, b), p(a, b), p(a, -b)]);
    }
    tint(g, 1);
    const can = ctx.get('metal');
    const x = 0.5 * (hash01(seed, 8) - 0.5);
    can.cylinder([x, 0.034, 0.2], [x + 0.11, 0.034, 0.26], 0.033, 0.033, 6);
  },
};

const manhole: PropDef = {
  height: 0.03,
  solidRadius: 0,
  build(ctx) {
    ctx.get(DARK_MATERIAL).cylinder([0, 0.003, 0], [0, 0.02, 0], 0.45, 0.45, 14, false, true);
    const g = ctx.get('rusted_metal');
    tint(g, 0.6);
    g.cylinder([0, 0.02, 0], [0, 0.026, 0], 0.38, 0.38, 14, false, true);
    tint(g, 1);
  },
};

const roadSign: PropDef = {
  height: 2.75,
  solidRadius: 0.04,
  build(ctx) {
    const g = ctx.get('metal');
    g.beam([0, 0, 0], [0, 2.3, 0], 0.05);
    const plate = ctx.get('barrier_orange');
    const a = 0.42,
      yc = 2.3;
    plate.polygon([
      [0.035, yc - a, 0],
      [0.035, yc, -a],
      [0.035, yc + a, 0],
      [0.035, yc, a],
    ]);
    g.polygon([
      [0.027, yc, a],
      [0.027, yc + a, 0],
      [0.027, yc, -a],
      [0.027, yc - a, 0],
    ]);
    const mark = ctx.get(DARK_MATERIAL);
    mark.polygon([
      [0.04, yc - 0.2, 0.04],
      [0.04, yc - 0.2, -0.04],
      [0.04, yc + 0.2, -0.04],
      [0.04, yc + 0.2, 0.04],
    ]);
    ctx.blob(0, 0, 0, 0.2, 0.3);
  },
};

/** Flat quad of road paint, 2 cm over the ground, in the unit square's coordinates. */
function paintQuad(
  g: GeometryBuilder,
  xa: number,
  za: number,
  xb: number,
  zb: number,
  seed: number,
  slant = 0,
): void {
  const wear = (x: number, z: number) => 0.72 + 0.28 * hash01(seed, x, z);
  g.polygon(
    [
      [xa - slant, 0.02, za],
      [xa + slant, 0.02, zb],
      [xb + slant, 0.02, zb],
      [xb - slant, 0.02, za],
    ],
    [wear(xa, za), wear(xa, zb), wear(xb, zb), wear(xb, za)],
  );
}

/** A painted line along local x; scale is [length, 1, width] in meters. */
function roadLine(material: string, shade = 1): PropDef {
  return {
    height: 0.02,
    solidRadius: 0,
    build(ctx, seed) {
      const g = ctx.get(material);
      tint(g, shade);
      for (let k = 0; k < 8; k++) paintQuad(g, k / 8 - 0.5, -0.5, (k + 1) / 8 - 0.5, 0.5, seed);
      tint(g, 1);
    },
  };
}

/** Six dashes along local x; scale is [length, 1, width]. */
const laneDashes: PropDef = {
  height: 0.02,
  solidRadius: 0,
  build(ctx, seed) {
    const g = ctx.get('plaster');
    for (let k = 0; k < 6; k++)
      for (let h = 0; h < 2; h++)
        paintQuad(
          g,
          (k + 0.15 + 0.25 * h) / 6 - 0.5,
          -0.5,
          (k + 0.4 + 0.25 * h) / 6 - 0.5,
          0.5,
          seed + h,
        );
  },
};

/** Zebra crossing: twelve bars side by side along local x; scale is [width across the road, 1, depth]. */
const zebra: PropDef = {
  height: 0.02,
  solidRadius: 0,
  build(ctx, seed) {
    const g = ctx.get('plaster');
    for (let k = 0; k < 12; k++)
      for (let h = 0; h < 3; h++)
        paintQuad(
          g,
          (2 * k + 0.5) / 24 - 0.5,
          h / 3 - 0.5,
          (2 * k + 1.5) / 24 - 0.5,
          (h + 1) / 3 - 0.5,
          seed,
        );
  },
};

/** Yellow and black warning chevrons along local x; scale is [length, 1, width]. */
const hazardBand: PropDef = {
  height: 0.02,
  solidRadius: 0,
  build(ctx, seed) {
    const yellow = ctx.get('taxi_yellow');
    const black = ctx.get(DARK_MATERIAL);
    const n = 12;
    for (let k = 0; k < n; k++)
      paintQuad(k % 2 ? black : yellow, k / n - 0.5, -0.5, (k + 1) / n - 0.5, 0.5, seed, 0.02);
  },
};

/** Checkerboard floor tiles, 16 by 20 to the unit square; scale is [x, 1, z] in meters. */
const checker: PropDef = {
  height: 0.02,
  solidRadius: 0,
  build(ctx, seed) {
    const g = ctx.get('plaster');
    const nx = 16,
      nz = 20;
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < nz; j++) {
        tint(g, ((i + j) % 2 ? 0.5 : 0.98) * (0.9 + 0.1 * hash01(seed, i, j)));
        g.polygon([
          [i / nx - 0.5, 0.02, j / nz - 0.5],
          [i / nx - 0.5, 0.02, (j + 1) / nz - 0.5],
          [(i + 1) / nx - 0.5, 0.02, (j + 1) / nz - 0.5],
          [(i + 1) / nx - 0.5, 0.02, j / nz - 0.5],
        ]);
      }
    tint(g, 1);
  },
};

/** Railway track along local x: two rails on sleepers. scale.x is the length in meters. */
const railTrack: PropDef = {
  height: 0.15,
  solidRadius: 0,
  build(ctx) {
    const tie = ctx.get('concrete');
    tint(tie, 0.62);
    const n = 64;
    for (let k = 0; k < n; k++) {
      const x = (k + 0.5) / n - 0.5;
      shadedBox(tie, [x - 0.002, 0, -1.2], [x + 0.002, 0.05, 1.2], { skipBottom: true });
    }
    tint(tie, 1);
    const g = ctx.get('metal');
    tint(g, 0.7);
    for (const z of [-0.72, 0.72])
      shadedBox(g, [-0.5, 0.05, z - 0.035], [0.5, 0.15, z + 0.035], { skipBottom: true });
    tint(g, 1);
  },
};

const acUnitProp: PropDef = {
  height: 0.78,
  solidRadius: 0.55,
  build(ctx, seed) {
    const g = ctx.get('metal');
    const dark = ctx.get(DARK_MATERIAL);
    for (const x of [-0.42, 0.3])
      shadedBox(dark, [x, 0, -0.3], [x + 0.12, 0.06, 0.3], { skipBottom: true, skipTop: true });
    tint(g, 0.9 + 0.15 * hash01(seed, 1));
    shadedBox(g, [-0.5, 0.06, -0.35], [0.5, 0.74, 0.35], { base: 0.75 });
    tint(g, 1);
    dark.cylinder([0, 0.74, 0], [0, 0.752, 0], 0.26, 0.26, 12, false, true);
    g.cylinder([0, 0.752, 0], [0, 0.76, 0], 0.06, 0.06, 6, false, true);
    shadedBox(dark, [0.5, 0.16, -0.28], [0.512, 0.62, 0.28]);
    ctx.blob(0, 0, 0, 0.75, 0.35);
  },
};

const roofVent: PropDef = {
  height: 0.66,
  solidRadius: 0.1,
  build(ctx) {
    const g = ctx.get('metal');
    g.cylinder([0, 0, 0], [0, 0.5, 0], 0.1, 0.1, 8, false, false);
    tint(g, 0.8);
    g.cylinder([0, 0.5, 0], [0, 0.64, 0], 0.2, 0.05, 8, true, true);
    tint(g, 1);
    ctx.blob(0, 0, 0, 0.25, 0.3);
  },
};

// ---------- port and yard ----------

/** A cable reel standing on its rims, axle along local z. */
const cableReel: PropDef = {
  height: 1.4,
  solidRadius: 0.75,
  build(ctx, seed) {
    const g = ctx.get('wood');
    tint(g, 0.8 + 0.2 * hash01(seed, 1));
    g.cylinder([0, 0.7, -0.45], [0, 0.7, -0.37], 0.7, 0.7, 16);
    g.cylinder([0, 0.7, 0.37], [0, 0.7, 0.45], 0.7, 0.7, 16);
    tint(g, 1);
    const dark = ctx.get(DARK_MATERIAL);
    dark.cylinder([0, 0.7, -0.37], [0, 0.7, 0.37], 0.44, 0.44, 14, false, false);
    dark.cylinder([0, 0.7, -0.46], [0, 0.7, 0.46], 0.08, 0.08, 8);
    ctx.blob(0, 0, 0, 0.9, 0.4);
  },
};

const palletStack: PropDef = {
  height: 0.75,
  solidRadius: 0.7,
  build(ctx, seed) {
    const g = ctx.get('wood');
    for (let k = 0; k < 5; k++) {
      const y = 0.145 * k;
      const dx = 0.05 * (hash01(seed, k, 1) - 0.5),
        dz = 0.05 * (hash01(seed, k, 2) - 0.5);
      tint(g, 0.7);
      for (const z of [-0.45, 0, 0.45])
        shadedBox(g, [dx - 0.6, y, dz + z - 0.05], [dx + 0.6, y + 0.1, dz + z + 0.05], {
          skipBottom: true,
          skipTop: true,
        });
      tint(g, 0.78 + 0.25 * hash01(seed, k));
      shadedBox(g, [dx - 0.6, y + 0.1, dz - 0.5], [dx + 0.6, y + 0.13, dz + 0.5]);
    }
    tint(g, 1);
    ctx.blob(0, 0, 0, 0.95, 0.4);
  },
};

/** Yard light: a pole on a concrete footing with four floodlights. Scale it up for a harbour mast. */
const floodlightMast: PropDef = {
  height: 9.8,
  solidRadius: 0.3,
  build(ctx) {
    const foot = ctx.get('concrete');
    shadedBox(foot, [-0.25, 0, -0.25], [0.25, 0.3, 0.25], { skipBottom: true, base: 0.7 });
    const g = ctx.get('metal');
    g.cylinder([0, 0.3, 0], [0, 9.2, 0], 0.15, 0.09, 8, false, false);
    g.beam([0, 9.3, -1.0], [0, 9.3, 1.0], 0.12);
    const lens = ctx.get('plaster');
    tint(lens, 1.2);
    for (const z of [-0.85, -0.3, 0.3, 0.85]) {
      shadedBox(g, [-0.05, 9.38, z - 0.2], [0.26, 9.76, z + 0.2]);
      lens.polygon([
        [0.265, 9.42, z + 0.16],
        [0.265, 9.42, z - 0.16],
        [0.265, 9.72, z - 0.16],
        [0.265, 9.72, z + 0.16],
      ]);
    }
    tint(lens, 1);
    ctx.blob(0, 0, 0, 0.55, 0.4);
  },
};

/**
 * Two mooring lines from a bollard top (the prop's position) up to hawse holes in a ship's side 1.25 m
 * away along local +x.
 */
const mooringLine: PropDef = {
  height: 6.5,
  solidRadius: 0,
  build(ctx) {
    const g = ctx.get('wood');
    const dark = ctx.get(DARK_MATERIAL);
    tint(g, 0.95, [1, 0.9, 0.68]);
    for (const [ex, ey, ez] of [
      [1.22, 5.4, 3],
      [1.22, 6.1, -4.5],
    ] as const) {
      const at = (t: number): V3 => [ex * t, -0.15 + (ey + 0.15) * t - 2.4 * t * (1 - t), ez * t];
      const n = 5;
      for (let k = 0; k < n; k++) g.beam(at(k / n), at((k + 1) / n), 0.07);
      shadedBox(dark, [1.2, ey - 0.22, ez - 0.32], [1.236, ey + 0.22, ez + 0.32]);
    }
    tint(g, 1);
  },
};

// ---------- backdrops (meant for outside the bounds) ----------

/** Quad with its front toward `n`, whatever order the corners come in. */
function quadFacing(g: GeometryBuilder, p: readonly V3[], n: V3): void {
  const [a, b, c] = p as [V3, V3, V3];
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const;
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const;
  const d =
    (u[1] * v[2] - u[2] * v[1]) * n[0] +
    (u[2] * v[0] - u[0] * v[2]) * n[1] +
    (u[0] * v[1] - u[1] * v[0]) * n[2];
  g.polygon(d >= 0 ? [...p] : [...p].reverse());
}

/** A rectangle on one side of a box centered on the origin: `side` 0..3 = +x, -x, +z, -z. */
function sidePanel(
  g: GeometryBuilder,
  side: number,
  half: number,
  a: number,
  b: number,
  ya: number,
  yb: number,
): void {
  const s = side % 2 ? -1 : 1;
  const pts: [V3, V3, V3, V3] =
    side < 2
      ? [
          [s * half, ya, a],
          [s * half, ya, b],
          [s * half, yb, b],
          [s * half, yb, a],
        ]
      : [
          [a, ya, s * half],
          [b, ya, s * half],
          [b, yb, s * half],
          [a, yb, s * half],
        ];
  quadFacing(g, pts, side < 2 ? [s, 0, 0] : [0, 0, s]);
}

/** A city block for the skyline: rows of windows, a cornice and something on the roof. */
function building(material: string): PropDef {
  return {
    height: 36,
    solidRadius: 8,
    build(ctx, seed) {
      const g = ctx.get(material);
      const glass = ctx.get('storefront_glass');
      const hw = 7,
        H = 30;
      const k = 0.8 + 0.25 * hash01(seed, 1);
      tint(g, k);
      shadedBox(g, [-hw, -1, -hw], [hw, H - 0.8, hw], {
        skipTop: true,
        skipBottom: true,
        base: 0.7,
        band: 6,
      });
      tint(g, k * 0.8);
      shadedBox(g, [-hw - 0.25, H - 0.8, -hw - 0.25], [hw + 0.25, H, hw + 0.25]);
      if (hash01(seed, 2) > 0.4)
        shadedBox(g, [-3, H, -2.5], [2.5, H + 3.2, 3], { skipBottom: true, base: 0.8 });
      if (hash01(seed, 3) > 0.5) {
        tint(g, k * 0.6);
        g.cylinder([4, H, -4], [4, H + 3.4, -4], 1.6, 1.6, 10, false, false);
        g.cylinder([4, H + 3.4, -4], [4, H + 4.4, -4], 1.6, 0.2, 10, false, true);
      }
      tint(g, 1);
      const cols = ctx.detail === 'low' ? 1 : 4;
      const cell = (2 * hw - 1.8) / cols;
      for (let fl = 0; fl < 9; fl++)
        for (let side = 0; side < 4; side++)
          for (let c = 0; c < cols; c++) {
            tint(glass, 0.5 + 0.5 * hash01(seed, fl * 4 + side, c));
            const a = -hw + 0.9 + cell * c + 0.45;
            sidePanel(glass, side, hw + 0.05, a, a + cell - 0.9, 2.2 + fl * 3, 3.9 + fl * 3);
          }
      tint(glass, 1);
    },
  };
}

/** Ship-to-shore gantry crane, boom along local +x. */
const gantryCrane: PropDef = {
  height: 50,
  solidRadius: 12,
  build(ctx, seed) {
    const g = ctx.get('rusted_metal');
    const k = 0.85 + 0.2 * hash01(seed, 1);
    tint(g, k);
    for (const sx of [-8, 8]) for (const sz of [-9, 9]) g.beam([sx, -1, sz], [sx, 30, sz], 1.1);
    for (const sz of [-9, 9]) {
      g.beam([-8, 30, sz], [8, 30, sz], 1);
      g.beam([-8, 11, sz], [8, 11, sz], 0.8);
      g.beam([-8, 11, sz], [8, 30, sz], 0.5);
    }
    for (const sx of [-8, 8]) {
      g.beam([sx, 30, -9], [sx, 30, 9], 1);
      g.beam([sx, 11, -9], [sx, 11, 9], 0.8);
    }
    for (const sz of [-3, 3]) {
      g.beam([-20, 32, sz], [38, 32, sz], 1.4);
      g.beam([-8, 31, sz], [-2, 48, 0], 0.7);
      g.beam([4, 31, sz], [-2, 48, 0], 0.7);
    }
    for (const x of [36, 18, -19]) g.beam([-2, 48, 0], [x, 32.5, 0], 0.35);
    tint(g, k * 0.8);
    shadedBox(g, [-16, 32.7, -3.5], [-6, 37, 3.5], { base: 0.8 });
    shadedBox(g, [14, 29.3, -1.5], [17, 31.3, 1.5]);
    for (const z of [-1, 1]) g.beam([15.5, 29.3, z], [15.5, 22, z], 0.16);
    tint(g, 1);
    shadedBox(ctx.get(DARK_MATERIAL), [12.5, 21.5, -1.3], [18.5, 22, 1.3]);
  },
};

const CONTAINER_PAINT: V3[] = [
  [1.1, 0.36, 0.3],
  [0.32, 0.62, 1.1],
  [0.36, 0.82, 0.5],
  [1.2, 0.95, 0.25],
  [0.9, 0.9, 0.9],
];

/** A row of five container stacks along local x, one to four high. */
const containerRow: PropDef = {
  height: 10.6,
  solidRadius: 16,
  build(ctx, seed) {
    const g = ctx.get('container');
    for (let c = 0; c < 5; c++) {
      const xa = -15.6 + 6.25 * c;
      const n = 1 + Math.floor(hash01(seed, c, 1) * 3.99);
      for (let l = 0; l < n; l++) {
        const paint = CONTAINER_PAINT[Math.floor(hash01(seed, c, l + 2) * CONTAINER_PAINT.length)]!;
        tint(g, 0.8 + 0.2 * hash01(seed, c, l + 9), paint);
        shadedBox(g, [xa, l * 2.6, -1.22], [xa + 6.06, l * 2.6 + 2.59, 1.22], {
          skipBottom: true,
          base: 0.82,
        });
      }
    }
    tint(g, 1);
  },
};

/** Accommodation block, bridge, funnel and mast of a cargo ship; local x runs along the ship. */
const shipSuperstructure: PropDef = {
  height: 27,
  solidRadius: 12,
  build(ctx) {
    const white = ctx.get('plaster');
    const dark = ctx.get(DARK_MATERIAL);
    tint(white, 0.92);
    shadedBox(white, [-7, 0, -9], [7, 5.5, 9], { skipBottom: true, base: 0.8 });
    shadedBox(white, [-6, 5.5, -8], [6, 10.5, 8], { skipBottom: true });
    shadedBox(white, [-4.5, 10.5, -11], [4.5, 13.3, 11]);
    tint(white, 0.75);
    shadedBox(white, [-5, 13.3, -11.3], [5, 13.6, 11.3]);
    white.beam([2, 13.6, 0], [2, 26, 0], 0.35);
    white.beam([2, 22, -3], [2, 22, 3], 0.2);
    white.beam([2, 24.5, -1.6], [2, 24.5, 1.6], 0.3);
    tint(white, 1);
    // Window ribbons: [half extent in x, half extent in z, bottom, top].
    for (const [hx, hz, ya, yb] of [
      [7, 9, 3.1, 4.3],
      [6, 8, 7.6, 8.9],
      [4.5, 11, 11.4, 12.6],
    ] as const) {
      sidePanel(dark, 0, hx + 0.06, -hz + 0.8, hz - 0.8, ya, yb);
      sidePanel(dark, 1, hx + 0.06, -hz + 0.8, hz - 0.8, ya, yb);
      sidePanel(dark, 2, hz + 0.06, -hx + 0.8, hx - 0.8, ya, yb);
      sidePanel(dark, 3, hz + 0.06, -hx + 0.8, hx - 0.8, ya, yb);
    }
    const funnel = ctx.get('ship_hull');
    funnel.cylinder([-3.5, 10.5, 0], [-3.5, 20, 0], 2.1, 1.8, 12, false, false);
    dark.cylinder([-3.5, 20, 0], [-3.5, 20.6, 0], 1.85, 1.7, 12, false, true);
    tint(white, 0.9);
    white.cylinder([-3.5, 17, 0], [-3.5, 18.4, 0], 1.95, 1.9, 12, false, false);
    tint(white, 1);
  },
};

/** One end of a ship beyond the map: local +x runs away from the map, the quay side is the z = 0 line. */
function shipEnd(side: 1 | -1): PropDef {
  return {
    height: side < 0 ? 12.3 : 10.6,
    solidRadius: 20,
    build(ctx) {
      const g = ctx.get('ship_hull');
      // Bow (ship on the -z side) or stern (ship on the +z side). Winding as rectLoop.
      const loop: XZ[] =
        side < 0
          ? [
              [0, 0],
              [16, 0],
              [28, -4],
              [36, -12],
              [28, -20],
              [16, -24],
              [0, -24],
            ]
          : [
              [0, 24],
              [20, 24],
              [26, 20],
              [26, 4],
              [20, 0],
              [0, 0],
            ];
      tint(g, 0.68);
      prism(g, loop, -1, 10, { skipBottom: true, base: 0.75 });
      tint(g, 0.6);
      prism(g, loop, 10, 10.5, { skipBottom: true });
      if (side < 0) prism(g, loop.slice(1, 6), 10.5, 12.2, { skipBottom: true });
      tint(g, 1);
    },
  };
}

/** A gabled transit shed, ridge along local x. */
const harbourShed: PropDef = {
  height: 13.2,
  solidRadius: 15,
  build(ctx, seed) {
    const g = ctx.get('corrugated_metal');
    const k = 0.8 + 0.25 * hash01(seed, 1);
    tint(g, k);
    shadedBox(g, [-15, -1, -9], [15, 8, 9], {
      skipTop: true,
      skipBottom: true,
      base: 0.7,
      band: 3,
    });
    quadFacing(
      g,
      [
        [15, 8, 9],
        [15, 8, -9],
        [15, 12.5, 0],
      ],
      [1, 0, 0],
    );
    quadFacing(
      g,
      [
        [-15, 8, 9],
        [-15, 8, -9],
        [-15, 12.5, 0],
      ],
      [-1, 0, 0],
    );
    tint(g, k * 0.7);
    quadFacing(
      g,
      [
        [-15.3, 7.85, 9.3],
        [15.3, 7.85, 9.3],
        [15.3, 12.5, 0],
        [-15.3, 12.5, 0],
      ],
      [0, 1, 0],
    );
    quadFacing(
      g,
      [
        [15.3, 7.85, -9.3],
        [-15.3, 7.85, -9.3],
        [-15.3, 12.5, 0],
        [15.3, 12.5, 0],
      ],
      [0, 1, 0],
    );
    shadedBox(g, [-9, 12.3, -0.6], [9, 13.1, 0.6]);
    tint(g, 1);
    const dark = ctx.get(DARK_MATERIAL);
    for (const side of [2, 3]) for (const x of [-8, 6]) sidePanel(dark, side, 9.08, x, x + 5, 0, 6);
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
  bin,
  litter,
  manhole,
  road_sign: roadSign,
  road_line: roadLine('plaster', 0.95),
  road_line_yellow: roadLine('taxi_yellow'),
  rail_line: roadLine('rusted_metal', 0.55),
  lane_dashes: laneDashes,
  zebra,
  hazard_band: hazardBand,
  checker,
  rail_track: railTrack,
  ac_unit: acUnitProp,
  roof_vent: roofVent,
  cable_reel: cableReel,
  pallet_stack: palletStack,
  floodlight_mast: floodlightMast,
  mooring_line: mooringLine,
  building_brick: building('brick'),
  building_concrete: building('concrete'),
  building_plaster: building('plaster'),
  gantry_crane: gantryCrane,
  container_row: containerRow,
  ship_superstructure: shipSuperstructure,
  ship_bow: shipEnd(-1),
  ship_stern: shipEnd(1),
  harbour_shed: harbourShed,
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
