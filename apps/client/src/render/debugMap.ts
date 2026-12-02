// `/?debug=map`: top-down 2D view of a map (doc 10). North (-z) is up, east (+x) is right.
// Lanes are tinted from the map's `lanes` expressions, brushes are shaded by top height, and
// dragging with the mouse measures distances so lane sightline ranges can be checked.
import type { Lane, MapData } from '@game/shared';
import { FACING_VEC } from './mapBuilder';
import { specFor } from './materials';

export const LANE_COLORS: Record<Lane, string> = {
  long: '#3d7bd9',
  medium: '#3fae5a',
  short: '#d9583d',
};

export interface LaneRange {
  axis: 'x' | 'z';
  min: number;
  max: number;
  minInclusive: boolean;
  maxInclusive: boolean;
}

/**
 * Parses lane expressions like `x<-10`, `-10<=x<=10`, `x>10`, or `z>=5` (one axis, one or two bounds).
 * Returns null if the expression isn't in that form.
 */
export function parseLaneExpr(expr: string): LaneRange | null {
  const s = expr.replace(/\s+/g, '');
  const num = '(-?\\d+(?:\\.\\d+)?)';
  const op = '(<=|>=|<|>)';
  let m = new RegExp(`^${num}${op}([xz])${op}${num}$`).exec(s);
  if (m) {
    const [, a, op1, axis, op2, b] = m as unknown as [
      string,
      string,
      string,
      'x' | 'z',
      string,
      string,
    ];
    if (op1[0] !== op2[0]) return null;
    const lo = op1[0] === '<';
    const [va, vb] = [Number(a), Number(b)];
    return lo
      ? { axis, min: va, max: vb, minInclusive: op1 === '<=', maxInclusive: op2 === '<=' }
      : { axis, min: vb, max: va, minInclusive: op2 === '>=', maxInclusive: op1 === '>=' };
  }
  m = new RegExp(`^([xz])${op}${num}$`).exec(s);
  if (m) {
    const [, axis, o, v] = m as unknown as [string, 'x' | 'z', string, string];
    const n = Number(v);
    return o[0] === '<'
      ? { axis, min: -Infinity, max: n, minInclusive: false, maxInclusive: o === '<=' }
      : { axis, min: n, max: Infinity, minInclusive: o === '>=', maxInclusive: false };
  }
  m = new RegExp(`^${num}${op}([xz])$`).exec(s);
  if (m) {
    const [, v, o, axis] = m as unknown as [string, string, string, 'x' | 'z'];
    const n = Number(v);
    // "5<x" means x>5
    return o[0] === '<'
      ? { axis, min: n, max: Infinity, minInclusive: o === '<=', maxInclusive: false }
      : { axis, min: -Infinity, max: n, minInclusive: false, maxInclusive: o === '>=' };
  }
  return null;
}

export function inLane(r: LaneRange, x: number, z: number): boolean {
  const v = r.axis === 'x' ? x : z;
  const aboveMin = r.minInclusive ? v >= r.min : v > r.min;
  const belowMax = r.maxInclusive ? v <= r.max : v < r.max;
  return aboveMin && belowMax;
}

export function laneAt(map: MapData, x: number, z: number): Lane | null {
  for (const lane of ['long', 'medium', 'short'] as Lane[]) {
    const r = parseLaneExpr(map.lanes[lane] ?? '');
    if (r && inLane(r, x, z)) return lane;
  }
  return null;
}

/** Highest brush/ramp top under a point (for the hover readout). */
export function topHeightAt(map: MapData, x: number, z: number): number | null {
  let best: number | null = null;
  for (const b of map.brushes) {
    if (x >= b.min[0] && x <= b.max[0] && z >= b.min[2] && z <= b.max[2])
      best = best === null ? b.max[1] : Math.max(best, b.max[1]);
  }
  return best;
}

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return `rgb(${c((n >> 16) & 255)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

export function startDebugMap(
  container: HTMLElement,
  map: MapData,
  info: HTMLElement | null,
): () => void {
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'display:block;width:100%;height:100%;cursor:crosshair;background:#1b1f24';
  container.appendChild(canvas);
  const ctx = canvas.getContext('2d')!;

  // World extents: declared bounds plus every brush (in case something sticks out).
  let minX = map.bounds.min[0],
    maxX = map.bounds.max[0],
    minZ = map.bounds.min[2],
    maxZ = map.bounds.max[2];
  let minY = Infinity,
    maxY = -Infinity;
  for (const b of map.brushes) {
    minX = Math.min(minX, b.min[0]);
    maxX = Math.max(maxX, b.max[0]);
    minZ = Math.min(minZ, b.min[2]);
    maxZ = Math.max(maxZ, b.max[2]);
    minY = Math.min(minY, b.max[1]);
    maxY = Math.max(maxY, b.max[1]);
  }
  if (!isFinite(minY)) {
    minY = 0;
    maxY = 1;
  }

  let scale = 1,
    ox = 0,
    oy = 0;
  const sx = (x: number) => ox + (x - minX) * scale;
  const sy = (z: number) => oy + (z - minZ) * scale;
  const wx = (px: number) => (px - ox) / scale + minX;
  const wz = (py: number) => (py - oy) / scale + minZ;

  let hover: { x: number; y: number } | null = null;
  let ruler: { x0: number; z0: number; x1: number; z1: number } | null = null;
  let dragging = false;

  const lanes = (['long', 'medium', 'short'] as Lane[]).map((l) => ({
    lane: l,
    range: parseLaneExpr(map.lanes[l] ?? ''),
  }));

  function draw() {
    const dpr = window.devicePixelRatio || 1;
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const margin = 40;
    const panelW = 260;
    scale = Math.min((w - panelW - margin * 2) / (maxX - minX), (h - margin * 2) / (maxZ - minZ));
    ox = margin;
    oy = (h - (maxZ - minZ) * scale) / 2;

    ctx.clearRect(0, 0, w, h);

    // Lanes.
    for (const { lane, range } of lanes) {
      if (!range) continue;
      ctx.fillStyle = LANE_COLORS[lane] + '33';
      const lo = Math.max(range.min, range.axis === 'x' ? minX : minZ);
      const hi = Math.min(range.max, range.axis === 'x' ? maxX : maxZ);
      if (range.axis === 'x')
        ctx.fillRect(sx(lo), sy(minZ), (hi - lo) * scale, (maxZ - minZ) * scale);
      else ctx.fillRect(sx(minX), sy(lo), (maxX - minX) * scale, (hi - lo) * scale);
      ctx.fillStyle = LANE_COLORS[lane];
      ctx.font = 'bold 13px system-ui';
      ctx.textAlign = 'center';
      if (range.axis === 'x') ctx.fillText(lane.toUpperCase(), sx((lo + hi) / 2), sy(maxZ) + 18);
    }

    // Brushes, low to high so platforms draw on top.
    const brushes = [...map.brushes].sort((a, b) => a.max[1] - b.max[1]);
    for (const b of brushes) {
      const t = (b.max[1] - minY) / Math.max(1e-6, maxY - minY);
      ctx.fillStyle = shade(specFor(b.material).color, 0.45 + 0.6 * t);
      const x = sx(b.min[0]),
        y = sy(b.min[2]),
        bw = (b.max[0] - b.min[0]) * scale,
        bh = (b.max[2] - b.min[2]) * scale;
      const isFloor = b.tags?.includes('floor');
      ctx.globalAlpha = isFloor ? 0.35 : 0.9;
      ctx.fillRect(x, y, bw, bh);
      ctx.globalAlpha = 1;
      if (b.tags?.includes('platform')) {
        ctx.strokeStyle = '#ffd34d';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, bw - 2, bh - 2);
      } else if (!isFloor) {
        ctx.strokeStyle = 'rgba(0,0,0,0.5)';
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, bw, bh);
      }
    }

    // Ramps.
    for (const r of map.ramps) {
      const dx = r.to[0] - r.from[0],
        dz = r.to[2] - r.from[2];
      const len = Math.hypot(dx, dz) || 1;
      const px = (-dz / len) * (r.width / 2),
        pz = (dx / len) * (r.width / 2);
      ctx.fillStyle = 'rgba(200,200,255,0.55)';
      ctx.beginPath();
      ctx.moveTo(sx(r.from[0] - px), sy(r.from[2] - pz));
      ctx.lineTo(sx(r.from[0] + px), sy(r.from[2] + pz));
      ctx.lineTo(sx(r.to[0] + px), sy(r.to[2] + pz));
      ctx.lineTo(sx(r.to[0] - px), sy(r.to[2] - pz));
      ctx.closePath();
      ctx.fill();
      arrow(sx(r.from[0]), sy(r.from[2]), sx(r.to[0]), sy(r.to[2]), '#334');
    }

    // Ladders: a bar at the wall face and a tick pointing into the wall.
    for (const l of map.ladders) {
      const [fx, fz] = FACING_VEC[l.facing];
      const lx = -fz * 0.45,
        lz = fx * 0.45;
      ctx.strokeStyle = '#ff9a1f';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(sx(l.base[0] - lx), sy(l.base[2] - lz));
      ctx.lineTo(sx(l.base[0] + lx), sy(l.base[2] + lz));
      ctx.stroke();
      arrow(
        sx(l.base[0] - fx * 1.2),
        sy(l.base[2] - fz * 1.2),
        sx(l.base[0]),
        sy(l.base[2]),
        '#ff9a1f',
      );
    }

    // Spawns: dot in the lane color plus a facing arrow (yaw 0 = -z = up on screen).
    for (const sp of map.spawns) {
      const yaw = (sp.yaw * Math.PI) / 180;
      const x = sx(sp.pos[0]),
        y = sy(sp.pos[2]);
      arrow(x, y, sx(sp.pos[0] - Math.sin(yaw) * 2), sy(sp.pos[2] - Math.cos(yaw) * 2), '#fff');
      ctx.fillStyle = LANE_COLORS[sp.lane];
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Bounds and grid labels every 10 m.
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 1;
    ctx.strokeRect(
      sx(map.bounds.min[0]),
      sy(map.bounds.min[2]),
      (map.bounds.max[0] - map.bounds.min[0]) * scale,
      (map.bounds.max[2] - map.bounds.min[2]) * scale,
    );
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.font = '10px system-ui';
    ctx.textAlign = 'center';
    for (let x = Math.ceil(minX / 10) * 10; x <= maxX; x += 10)
      ctx.fillText(String(x), sx(x), sy(minZ) - 6);
    ctx.textAlign = 'right';
    for (let z = Math.ceil(minZ / 10) * 10; z <= maxZ; z += 10)
      ctx.fillText(String(z), sx(minX) - 6, sy(z) + 3);
    ctx.textAlign = 'left';
    ctx.fillText('N ↑  (-z)', sx(minX), sy(minZ) - 20);

    // Scale bar (10 m).
    ctx.fillStyle = '#fff';
    ctx.fillRect(sx(minX), sy(maxZ) + 26, 10 * scale, 3);
    ctx.fillText('10 m', sx(minX) + 10 * scale + 6, sy(maxZ) + 31);

    // Ruler.
    if (ruler) {
      const d = Math.hypot(ruler.x1 - ruler.x0, ruler.z1 - ruler.z0);
      ctx.strokeStyle = '#ff4fd8';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(sx(ruler.x0), sy(ruler.z0));
      ctx.lineTo(sx(ruler.x1), sy(ruler.z1));
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#ff4fd8';
      ctx.font = 'bold 13px system-ui';
      ctx.fillText(`${d.toFixed(1)} m`, sx(ruler.x1) + 8, sy(ruler.z1) - 8);
    }

    // Side panel.
    const counts = { long: 0, medium: 0, short: 0 } as Record<Lane, number>;
    for (const sp of map.spawns) counts[sp.lane]++;
    const px = w - panelW + 10;
    let py = 30;
    const line = (t: string, color = '#e8eef4', font = '12px system-ui') => {
      ctx.fillStyle = color;
      ctx.font = font;
      ctx.textAlign = 'left';
      ctx.fillText(t, px, py);
      py += 18;
    };
    line(map.name, '#fff', 'bold 15px system-ui');
    line(`${map.id}  ·  ${(maxX - minX).toFixed(0)} × ${(maxZ - minZ).toFixed(0)} m`);
    line(
      `${map.brushes.length} brushes · ${map.ramps.length} ramps · ${map.ladders.length} ladders`,
    );
    line(
      `${map.spawns.length} spawns: long ${counts.long} · medium ${counts.medium} · short ${counts.short}`,
    );
    py += 8;
    for (const { lane } of lanes) line(`■ ${lane}: ${map.lanes[lane]}`, LANE_COLORS[lane]);
    line('▭ platform', '#ffd34d');
    line('▬ ladder (arrow → wall)', '#ff9a1f');
    line('▰ ramp (arrow → uphill)', '#c8c8ff');
    py += 8;
    line(`Brush shade: top height ${minY.toFixed(1)} → ${maxY.toFixed(1)} m`, '#aab');
    line('Drag to measure distance', '#aab');
    if (hover) {
      py += 8;
      const x = wx(hover.x),
        z = wz(hover.y);
      const top = topHeightAt(map, x, z);
      line(`x ${x.toFixed(1)}  z ${z.toFixed(1)}`, '#fff');
      line(
        `top ${top === null ? '—' : top.toFixed(2) + ' m'}  ·  lane ${laneAt(map, x, z) ?? '—'}`,
        '#fff',
      );
    }
    if (info) info.textContent = `debug=map  |  ${map.name}  |  ?map=<id> to switch`;
  }

  function arrow(x0: number, y0: number, x1: number, y1: number, color: string) {
    const a = Math.atan2(y1 - y0, x1 - x0);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 - 6 * Math.cos(a - 0.4), y1 - 6 * Math.sin(a - 0.4));
    ctx.lineTo(x1 - 6 * Math.cos(a + 0.4), y1 - 6 * Math.sin(a + 0.4));
    ctx.closePath();
    ctx.fill();
  }

  const pos = (e: MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const onDown = (e: MouseEvent) => {
    const p = pos(e);
    dragging = true;
    ruler = { x0: wx(p.x), z0: wz(p.y), x1: wx(p.x), z1: wz(p.y) };
    draw();
  };
  const onMove = (e: MouseEvent) => {
    hover = pos(e);
    if (dragging && ruler) {
      ruler.x1 = wx(hover.x);
      ruler.z1 = wz(hover.y);
    }
    draw();
  };
  const onUp = () => {
    dragging = false;
  };
  canvas.addEventListener('mousedown', onDown);
  canvas.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  const ro = new ResizeObserver(draw);
  ro.observe(container);
  draw();

  return () => {
    ro.disconnect();
    canvas.removeEventListener('mousedown', onDown);
    canvas.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    canvas.remove();
  };
}
