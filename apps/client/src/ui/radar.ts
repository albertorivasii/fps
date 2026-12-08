// HUD radar logic (doc 11): enemies appear as dots only while they fire, CoD-style. Pure, so it is
// unit-tested without a DOM. The netcode records a ping per remote shot (snapshot `shots`, at the
// shooter's interpolated position when the view reaches that tick); radarView.ts draws them.
import { RADAR } from '@game/shared';

/** One firing enemy: where they were at their latest shot and when (ms, performance.now clock). */
export interface RadarPing {
  id: number;
  x: number;
  z: number;
  at: number;
}

/** v14 TDM: a living teammate, always on the radar (blue dot). */
export interface RadarMate {
  id: number;
  x: number;
  z: number;
}

/** A point on the radar: unit disc, x right, y down (screen), up = the way you face. */
export interface RadarPoint {
  x: number;
  y: number;
  /** True when the target was beyond `rangeM` and was pinned to the rim. */
  clamped: boolean;
}

/** What the radar needs each frame (UiView.radar). */
export interface RadarFrame {
  /** Your position (m) and view yaw (rad, D35). */
  x: number;
  z: number;
  yaw: number;
  /** Horizontal FOV (deg) for the view-cone wedge. */
  hfovDeg: number;
  pings: readonly RadarPing[];
  /** v14 TDM: living teammates (always drawn). Absent or empty in FFA. */
  mates?: readonly RadarMate[];
  /** Client clock (ms, performance.now), for ping ages. */
  now: number;
}

/** Total time (ms) a ping is visible: hold + fade. */
export const RADAR_PING_MS = RADAR.pingHoldMs + RADAR.pingFadeMs;

/**
 * World offset (dx, dz) from the player to radar coordinates for a player facing `yaw` (D35: yaw 0
 * faces -z, +yaw turns left). Forward maps to -y (up), the player's right to +x. Points beyond
 * `rangeM` are pinned to the rim (length 1). Writes into `out` (no allocation).
 */
export function worldToRadar(
  dx: number,
  dz: number,
  yaw: number,
  rangeM: number = RADAR.rangeM,
  out: RadarPoint = { x: 0, y: 0, clamped: false },
): RadarPoint {
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  // forward = (-sin, -cos), right = (cos, -sin) in (x, z).
  const fwd = -dx * s - dz * c;
  const right = dx * c - dz * s;
  let x = right / rangeM;
  let y = -fwd / rangeM;
  const len = Math.hypot(x, y);
  out.clamped = len > 1;
  if (len > 1) {
    x /= len;
    y /= len;
  }
  out.x = x;
  out.y = y;
  return out;
}

/** Opacity of a ping `ageMs` old: 1 while held, then a linear fade to 0. */
export function pingAlpha(ageMs: number): number {
  if (ageMs < 0) return 1;
  if (ageMs < RADAR.pingHoldMs) return 1;
  const t = (ageMs - RADAR.pingHoldMs) / RADAR.pingFadeMs;
  return t >= 1 ? 0 : 1 - t;
}

/**
 * The live pings: one per shooter, moved to the latest shot. Slots are reused, so recording a shot
 * allocates nothing once the list is full.
 */
export class RadarPings {
  readonly list: RadarPing[] = [];

  record(id: number, x: number, z: number, now: number): void {
    let slot: RadarPing | undefined;
    let oldest: RadarPing | undefined;
    for (const p of this.list) {
      if (p.id === id) {
        slot = p;
        break;
      }
      if (!oldest || p.at < oldest.at) oldest = p;
    }
    if (!slot) {
      if (oldest && (now - oldest.at >= RADAR_PING_MS || this.list.length >= RADAR.maxPings))
        slot = oldest;
      else {
        this.list.push({ id, x, z, at: now });
        return;
      }
    }
    slot.id = id;
    slot.x = x;
    slot.z = z;
    slot.at = now;
  }

  clear(): void {
    this.list.length = 0;
  }
}

/** True if any ping is still visible at `now`. */
export function anyPingActive(pings: readonly RadarPing[], now: number): boolean {
  for (const p of pings) if (now - p.at < RADAR_PING_MS) return true;
  return false;
}
