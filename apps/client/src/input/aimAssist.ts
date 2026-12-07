// Controller aim assist (doc 07 "Aim assist"). Pure and DOM-free so it runs under Vitest; the game
// (net/onlineGame.ts) feeds it the interpolated remote players and a map line-of-sight test once per
// render frame, and applies the result to InputState. Client-only view adjustment: the InputCmd still
// carries plain yaw/pitch and the server stays authoritative.
//
// Two parts, both only while the pad is the device in use, never for the mouse:
//   slowdown: inside a cone around a visible enemy, the right stick turns slower (lookScale < 1);
//   tracking: while a stick is pushed, a fraction of the target's angular motion relative to the
//             camera (its strafing and yours) is added to the view, capped in degrees per second.
// There is no snap and no pull while both sticks are at rest.
import { HITBOX } from '@game/shared';
import type { V3 } from '@game/shared';
import { AIM_ASSIST } from './gamepadConfig';
import { wrapAngle } from './inputState';

const DEG = Math.PI / 180;

/** A remote player as the renderer has it (an InterpPlayer satisfies this). */
export interface AimCandidate {
  readonly id: number;
  /** Feet position. */
  readonly pos: V3;
  readonly crouching: boolean;
  readonly alive: boolean;
  readonly spawnProtected: boolean;
}

export interface AimAssistFrame {
  /** Setting on (and strength > 0). */
  enabled: boolean;
  /** 0..1 (the settings slider / 100). */
  strength: number;
  /** The pad is the input device in use (last look or move came from it). */
  usingPad: boolean;
  /** Camera eye position and the aim angles (radians, InputState convention). */
  eye: V3;
  yaw: number;
  pitch: number;
  /** Aiming down sights (adsT past the threshold). */
  ads: boolean;
  /** Right / left stick deflection after the deadzone this frame, 0..1 (0 = at rest). */
  lookStick: number;
  moveStick: number;
  /** Frame time, s. */
  dt: number;
  /** Other players (the caller leaves the local player out). */
  targets: readonly AimCandidate[];
  /** True when nothing in the map blocks the line from `eye` to `point`. */
  visible(eye: V3, point: V3): boolean;
}

export interface AimAssistResult {
  /** Multiplier for right-stick look speed (1 = none). */
  lookScale: number;
  /** View rotation to add this frame, radians (yaw: + = left, pitch: + = up). */
  dYaw: number;
  dPitch: number;
  /** The target the assist is on, or null. */
  targetId: number | null;
}

const NONE: AimAssistResult = { lookScale: 1, dYaw: 0, dPitch: 0, targetId: null };

/** Chest-height aim point: halfway between the bottom of the chest and the top of the body. */
export function chestPoint(c: AimCandidate): V3 {
  const hb = c.crouching ? HITBOX.crouch : HITBOX.stand;
  return { x: c.pos.x, y: c.pos.y + (hb.chestBottom + hb.bodyTop) / 2, z: c.pos.z };
}

/** Yaw/pitch (InputState convention) of the direction from `eye` to `p`. */
export function bearing(eye: V3, p: V3): { yaw: number; pitch: number; dist: number } {
  const dx = p.x - eye.x;
  const dy = p.y - eye.y;
  const dz = p.z - eye.z;
  const flat = Math.hypot(dx, dz);
  return {
    yaw: Math.atan2(-dx, -dz),
    pitch: Math.atan2(dy, flat),
    dist: Math.hypot(flat, dy),
  };
}

/** Angle between the view direction (yaw, pitch) and a direction (yaw2, pitch2), radians. */
export function angleBetween(yaw: number, pitch: number, yaw2: number, pitch2: number): number {
  const cp = Math.cos(pitch);
  const cp2 = Math.cos(pitch2);
  const dot =
    Math.sin(yaw) * cp * Math.sin(yaw2) * cp2 +
    Math.sin(pitch) * Math.sin(pitch2) +
    Math.cos(yaw) * cp * Math.cos(yaw2) * cp2;
  return Math.acos(Math.max(-1, Math.min(1, dot)));
}

/** Half-angle of the assist cone around a target `dist` metres away. */
export function coneAngle(dist: number): number {
  return Math.atan((AIM_ASSIST.bodyRadiusM + AIM_ASSIST.marginM) / Math.max(dist, 1e-3));
}

/** Per-frame aim assist with a little memory (the target's bearing last frame, for its velocity). */
export class AimAssist {
  private prev: { id: number; yaw: number; pitch: number } | null = null;

  /** Forget the tracked target (respawn, map change). */
  reset(): void {
    this.prev = null;
  }

  update(f: AimAssistFrame): AimAssistResult {
    const strength = Math.max(0, Math.min(1, f.strength));
    if (!f.enabled || strength <= 0 || !f.usingPad) {
      this.prev = null;
      return NONE;
    }
    const range = f.ads ? AIM_ASSIST.rangeAdsM : AIM_ASSIST.rangeHipM;

    // Enemies inside their cone, nearest to the crosshair first; the first one in sight wins.
    const inCone: { id: number; point: V3; yaw: number; pitch: number; angle: number }[] = [];
    for (const t of f.targets) {
      if (!t.alive || t.spawnProtected) continue;
      const point = chestPoint(t);
      const b = bearing(f.eye, point);
      if (b.dist > range || b.dist < 1e-3) continue;
      const angle = angleBetween(f.yaw, f.pitch, b.yaw, b.pitch);
      if (angle > coneAngle(b.dist)) continue;
      inCone.push({ id: t.id, point, yaw: b.yaw, pitch: b.pitch, angle });
    }
    inCone.sort((a, b) => a.angle - b.angle);
    const target = inCone.find((c) => f.visible(f.eye, c.point));
    if (!target) {
      this.prev = null;
      return NONE;
    }

    const slow = f.ads ? AIM_ASSIST.slowdownAds : AIM_ASSIST.slowdownHip;
    const lookScale = 1 - strength * (1 - slow);

    // Tracking: the target's bearing change since last frame (its motion and ours), followed by a
    // fraction while a stick is pushed. Needs the same target last frame and a sane frame time.
    let dYaw = 0;
    let dPitch = 0;
    const prev = this.prev;
    this.prev = { id: target.id, yaw: target.yaw, pitch: target.pitch };
    const dt = f.dt;
    if (prev && prev.id === target.id && dt > 0 && dt <= AIM_ASSIST.maxFrameDt) {
      const by = wrapAngle(target.yaw - prev.yaw);
      const bp = target.pitch - prev.pitch;
      const jump = Math.hypot(by, bp);
      const input = f.lookStick > 0 || f.moveStick > 0;
      if (input && jump <= AIM_ASSIST.maxBearingJumpDeg * DEG) {
        const frac = strength * (f.ads ? AIM_ASSIST.trackAds : AIM_ASSIST.trackHip);
        dYaw = by * frac;
        dPitch = bp * frac;
        const cap = strength * AIM_ASSIST.trackMaxDegPerSec * DEG * dt;
        const mag = Math.hypot(dYaw, dPitch);
        if (mag > cap) {
          dYaw *= cap / mag;
          dPitch *= cap / mag;
        }
      }
    }
    return { lookScale, dYaw, dPitch, targetId: target.id };
  }
}
