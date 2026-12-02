/* eslint-disable no-restricted-imports, no-restricted-globals -- dev script run with tsx in Node; not part of the shared runtime */
/**
 * Top-down SVG preview of a map JSON, for checking layouts by eye.
 *
 *   npx tsx packages/shared/scripts/render-map.ts <map.json> <out.svg> [--no-validate]
 *
 * Brushes are shaded by top height, platforms are drawn in orange (see-through so the
 * walls under a roof stay visible), ramps show an arrow pointing uphill, ladders are
 * green bars on the wall with a tick toward the wall, spawns are arrows colored by lane,
 * and lanes are tinted when the `lanes` strings are simple x/z ranges.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import type { Lane, MapData } from '../src/maps/schema';
import { facingVector, validateMap } from '../src/maps/validate';

const [, , inPath, outPath, ...flags] = process.argv;
if (!inPath || !outPath) {
  console.error('usage: tsx render-map.ts <map.json> <out.svg> [--no-validate]');
  process.exit(1);
}
const map = JSON.parse(readFileSync(inPath, 'utf8')) as MapData;

const PX = 12; // pixels per meter
const PAD = 40;
const LEGEND = 170;
const [x0, , z0] = map.bounds.min;
const [x1, , z1] = map.bounds.max;
const W = (x1 - x0) * PX + PAD * 2;
const H = (z1 - z0) * PX + PAD * 2 + LEGEND;
const sx = (x: number): number => (x - x0) * PX + PAD;
const sz = (z: number): number => (z - z0) * PX + PAD;
const n = (v: number): string => (Math.round(v * 10) / 10).toString();

const LANE_COLOR: Record<Lane, string> = { long: '#2f6fd6', medium: '#2e9e4f', short: '#d23c3c' };

// height → color ramp
const STOPS: [number, [number, number, number]][] = [
  [-2, [150, 125, 85]],
  [-1.5, [184, 156, 104]],
  [0, [239, 227, 194]],
  [1.2, [200, 163, 107]],
  [3.5, [141, 110, 79]],
  [7, [58, 48, 40]],
];
function heightColor(h: number): string {
  if (h <= STOPS[0]![0]) return rgb(STOPS[0]![1]);
  for (let i = 1; i < STOPS.length; i++) {
    const [ha, ca] = STOPS[i - 1]!;
    const [hb, cb] = STOPS[i]!;
    if (h <= hb) {
      const t = (h - ha) / (hb - ha);
      return rgb([0, 1, 2].map((k) => ca[k]! + (cb[k]! - ca[k]!) * t) as [number, number, number]);
    }
  }
  return rgb(STOPS[STOPS.length - 1]![1]);
}
function rgb(c: [number, number, number]): string {
  return `rgb(${c.map((v) => Math.round(v)).join(',')})`;
}

// "x<-14.5", "-14.5<=x<=12", "x>12" (also z)
function laneRange(expr: string): { axis: 'x' | 'z'; lo: number; hi: number } | null {
  const num = '(-?\\d+(?:\\.\\d+)?)';
  let m = new RegExp(`^\\s*${num}\\s*<=?\\s*([xz])\\s*<=?\\s*${num}\\s*$`).exec(expr);
  if (m) return { axis: m[2] as 'x' | 'z', lo: Number(m[1]), hi: Number(m[3]) };
  m = new RegExp(`^\\s*([xz])\\s*<=?\\s*${num}\\s*$`).exec(expr);
  if (m) return { axis: m[1] as 'x' | 'z', lo: -Infinity, hi: Number(m[2]) };
  m = new RegExp(`^\\s*([xz])\\s*>=?\\s*${num}\\s*$`).exec(expr);
  if (m) return { axis: m[1] as 'x' | 'z', lo: Number(m[2]), hi: Infinity };
  return null;
}

const out: string[] = [];
out.push(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Helvetica, Arial, sans-serif">`,
  `<rect width="${W}" height="${H}" fill="#ffffff"/>`,
  `<defs><pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="6" stroke="#b3541e" stroke-width="2"/></pattern>`,
  `<marker id="arr" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#5b3b16"/></marker></defs>`,
);

// bounds
out.push(
  `<rect x="${sx(x0)}" y="${sz(z0)}" width="${(x1 - x0) * PX}" height="${(z1 - z0) * PX}" fill="#f6f1e6" stroke="#999" stroke-dasharray="4 3"/>`,
);

// brushes, lowest tops first; walls go after platforms so door gaps under a roof stay visible
const isWall = (i: number): boolean => (map.brushes[i]!.tags ?? []).includes('wall');
/** A brush with ≥ 1.8 m of open space under it (lintel, awning, catwalk). */
function isOverhead(i: number): boolean {
  if ((map.brushes[i]!.tags ?? []).includes('awning')) return true;
  const b = map.brushes[i]!;
  let below = -Infinity;
  for (const o of map.brushes) {
    if (o === b || o.max[1] > b.min[1] + 1e-3) continue;
    if (o.min[0] < b.max[0] && o.max[0] > b.min[0] && o.min[2] < b.max[2] && o.max[2] > b.min[2])
      below = Math.max(below, o.max[1]);
  }
  return below > -Infinity && b.min[1] - below >= 1.8;
}
const order = map.brushes
  .map((b, i) => i)
  .sort(
    (a, b) =>
      Number(isWall(a)) - Number(isWall(b)) || map.brushes[a]!.max[1] - map.brushes[b]!.max[1],
  );
for (const i of order) {
  const b = map.brushes[i]!;
  const tags = b.tags ?? [];
  const isPlat = tags.includes('platform');
  const x = sx(b.min[0]);
  const y = sz(b.min[2]);
  const w = (b.max[0] - b.min[0]) * PX;
  const h = (b.max[2] - b.min[2]) * PX;
  const title = `<title>#${i} ${b.material} top ${n(b.max[1])} m [${tags.join(', ')}]</title>`;
  if (isPlat) {
    out.push(
      `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="#f08a3c" fill-opacity="0.38" stroke="#b3541e" stroke-width="2">${title}</rect>`,
      `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="url(#hatch)" fill-opacity="0.25" pointer-events="none"/>`,
    );
  } else if (isOverhead(i)) {
    // lintels, awnings: dashed outline only, so door gaps and what's under them stay visible
    out.push(
      `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="none" stroke="#5b3b16" stroke-width="1" stroke-dasharray="3 2">${title}</rect>`,
    );
  } else {
    const floor = tags.includes('floor');
    out.push(
      `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${heightColor(b.max[1])}" stroke="${floor ? 'none' : '#00000040'}" stroke-width="0.6">${title}</rect>`,
    );
  }
}

// ramps
for (const r of map.ramps) {
  const dx = r.to[0] - r.from[0];
  const dz = r.to[2] - r.from[2];
  const len = Math.hypot(dx, dz);
  const px = (-dz / len) * (r.width / 2);
  const pz = (dx / len) * (r.width / 2);
  const pts = [
    [r.from[0] + px, r.from[2] + pz],
    [r.to[0] + px, r.to[2] + pz],
    [r.to[0] - px, r.to[2] - pz],
    [r.from[0] - px, r.from[2] - pz],
  ]
    .map(([a, c]) => `${n(sx(a!))},${n(sz(c!))}`)
    .join(' ');
  out.push(
    `<polygon points="${pts}" fill="#d9c08f" stroke="#7a5a2a" stroke-width="1"><title>ramp ${n(r.from[1])}→${n(r.to[1])} m</title></polygon>`,
    `<line x1="${n(sx(r.from[0]))}" y1="${n(sz(r.from[2]))}" x2="${n(sx(r.to[0]))}" y2="${n(sz(r.to[2]))}" stroke="#5b3b16" stroke-width="1.5" marker-end="url(#arr)"/>`,
  );
}

// lane tint
for (const lane of Object.keys(LANE_COLOR) as Lane[]) {
  const rng = map.lanes?.[lane] ? laneRange(map.lanes[lane]) : null;
  if (!rng) continue;
  const lo = Math.max(rng.lo, rng.axis === 'x' ? x0 : z0);
  const hi = Math.min(rng.hi, rng.axis === 'x' ? x1 : z1);
  const rect =
    rng.axis === 'x'
      ? { x: sx(lo), y: sz(z0), w: (hi - lo) * PX, h: (z1 - z0) * PX }
      : { x: sx(x0), y: sz(lo), w: (x1 - x0) * PX, h: (hi - lo) * PX };
  out.push(
    `<rect x="${n(rect.x)}" y="${n(rect.y)}" width="${n(rect.w)}" height="${n(rect.h)}" fill="${LANE_COLOR[lane]}" fill-opacity="0.07" pointer-events="none"/>`,
    `<text x="${n(rect.x + rect.w / 2)}" y="${PAD - 8}" text-anchor="middle" font-size="13" font-weight="bold" fill="${LANE_COLOR[lane]}">${lane.toUpperCase()}</text>`,
  );
}

// grid
for (let x = Math.ceil(x0 / 5) * 5; x <= x1; x += 5)
  out.push(
    `<line x1="${sx(x)}" y1="${sz(z0)}" x2="${sx(x)}" y2="${sz(z1)}" stroke="#00000018"/>`,
    `<text x="${sx(x)}" y="${sz(z1) + 12}" font-size="9" text-anchor="middle" fill="#666">${x}</text>`,
  );
for (let z = Math.ceil(z0 / 5) * 5; z <= z1; z += 5)
  out.push(
    `<line x1="${sx(x0)}" y1="${sz(z)}" x2="${sx(x1)}" y2="${sz(z)}" stroke="#00000018"/>`,
    `<text x="${sx(x0) - 4}" y="${sz(z) + 3}" font-size="9" text-anchor="end" fill="#666">${z}</text>`,
  );

// ladders
map.ladders.forEach((l, i) => {
  const [fx, fz] = facingVector(l.facing);
  const bx = l.base[0];
  const bz = l.base[2];
  // bar along the wall face, offset slightly toward the climber
  const ox = bx - fx * 0.15;
  const oz = bz - fz * 0.15;
  const ax = -fz * 0.4;
  const az = fx * 0.4;
  out.push(
    `<line x1="${n(sx(ox - ax))}" y1="${n(sz(oz - az))}" x2="${n(sx(ox + ax))}" y2="${n(sz(oz + az))}" stroke="#0b8a3a" stroke-width="5"><title>ladder #${i} base y ${n(l.base[1])} h ${n(l.height)} facing ${l.facing}</title></line>`,
    `<line x1="${n(sx(ox - fx * 0.6))}" y1="${n(sz(oz - fz * 0.6))}" x2="${n(sx(ox))}" y2="${n(sz(oz))}" stroke="#0b8a3a" stroke-width="2"/>`,
    `<text x="${n(sx(ox - fx * 1.2))}" y="${n(sz(oz - fz * 1.2) + 3)}" font-size="8" text-anchor="middle" fill="#0b8a3a">L${i}</text>`,
  );
});

// spawns: yaw 0 = facing -z (up on screen); positive yaw turns toward -x
map.spawns.forEach((s, i) => {
  const yaw = (s.yaw * Math.PI) / 180;
  const dx = -Math.sin(yaw);
  const dz = -Math.cos(yaw);
  const cx = sx(s.pos[0]);
  const cz = sz(s.pos[2]);
  const tip = [cx + dx * 14, cz + dz * 14];
  const l = [cx - dz * 6 - dx * 4, cz + dx * 6 - dz * 4];
  const r = [cx + dz * 6 - dx * 4, cz - dx * 6 - dz * 4];
  out.push(
    `<circle cx="${n(cx)}" cy="${n(cz)}" r="5" fill="${LANE_COLOR[s.lane]}" stroke="#fff" stroke-width="1.5"/>`,
    `<polygon points="${tip.map(n).join(',')} ${l.map(n).join(',')} ${r.map(n).join(',')}" fill="${LANE_COLOR[s.lane]}" stroke="#fff" stroke-width="1"><title>spawn #${i} ${s.lane} y ${n(s.pos[1])} yaw ${s.yaw}</title></polygon>`,
    `<text x="${n(cx + 8)}" y="${n(cz + 12)}" font-size="9" font-weight="bold" fill="${LANE_COLOR[s.lane]}">S${i}</text>`,
  );
});

// legend + validator summary
const ly = sz(z1) + 26;
out.push(
  `<text x="${PAD}" y="${ly}" font-size="15" font-weight="bold">${map.name} (${map.id})  ${x1 - x0} × ${z1 - z0} m, north up</text>`,
);
const swatches: [string, string][] = [
  [heightColor(-1.5), 'top -1.5 m'],
  [heightColor(0), 'top 0 m'],
  [heightColor(1.2), 'top 1.2 m'],
  [heightColor(3.5), 'top 3.5 m'],
  [heightColor(7), 'top 7 m'],
  ['#f08a3c', 'platform'],
];
swatches.forEach(([c, label], i) => {
  const x = PAD + i * 95;
  out.push(
    `<rect x="${x}" y="${ly + 10}" width="14" height="14" fill="${c}" stroke="#0004"/><text x="${x + 18}" y="${ly + 21}" font-size="10">${label}</text>`,
  );
});
out.push(
  `<text x="${PAD}" y="${ly + 42}" font-size="10"><tspan fill="#0b8a3a" font-weight="bold">▬ ladder</tspan>   <tspan fill="#7a5a2a" font-weight="bold">→ ramp (uphill)</tspan>   spawns: <tspan fill="${LANE_COLOR.long}">long</tspan> <tspan fill="${LANE_COLOR.medium}">medium</tspan> <tspan fill="${LANE_COLOR.short}">short</tspan></text>`,
);
if (!flags.includes('--no-validate')) {
  const v = validateMap(map);
  const s = v.stats;
  const lines = [
    `validator: ${v.ok ? 'OK' : 'FAILED'}  errors ${v.errors.length}  warnings ${v.warnings.length}`,
    `walkable ${s.walkableArea} m²  ground ${s.groundArea} m²  platform ${s.platformArea} m² (${(s.platformShare * 100).toFixed(1)}%)`,
    `spawns ${s.spawns} (long ${s.spawnsPerLane.long}, medium ${s.spawnsPerLane.medium}, short ${s.spawnsPerLane.short})  farthest ${s.maxSpawnDistance} m = ${s.maxSpawnWalkSeconds} s`,
    ...v.errors.slice(0, 4).map((e) => `E: ${e}`),
    ...v.warnings.slice(0, 4).map((w) => `W: ${w}`),
  ];
  lines.forEach((t, i) =>
    out.push(
      `<text x="${PAD}" y="${ly + 62 + i * 13}" font-size="10" fill="${t.startsWith('E:') ? '#c00' : '#333'}">${t.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`,
    ),
  );
}
out.push('</svg>');
writeFileSync(outPath, out.join('\n'));
console.log(`wrote ${outPath}`);
