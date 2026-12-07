// Player hitboxes (doc 03): a head sphere and a body capsule per stance, sizes in config/player.ts.
// Plain data so the server can keep a history of them for lag compensation (track D).
import { BODY, HITBOX, MELEE } from '../config';
import { pointSegmentDistSq, rayCapsule, raySphere, segmentSegmentDistSq } from '../math/geom';
import type { V3 } from '../math/vec3';
import type { PlayerState, Stance } from './types';

export interface Hitboxes {
  headCenter: V3;
  headRadius: number;
  /** Body capsule segment, bottom then top. */
  bodyA: V3;
  bodyB: V3;
  bodyRadius: number;
  /** World height of the waist: body hits below it are leg hits. */
  legTopY: number;
  /** World height of the bottom of the chest: body hits below it are lower-body hits (s12). */
  chestBottomY: number;
}

export interface HitboxHit {
  /** Distance along the ray. */
  dist: number;
  headshot: boolean;
  /** Body hit with its impact point below the waist (`Hitboxes.legTopY`). Never true with headshot. */
  legshot: boolean;
  /**
   * Body hit with its impact point below the bottom of the chest (`Hitboxes.chestBottomY`): stomach,
   * hips or legs. Every leg hit is also a lower-body hit. Never true with headshot.
   */
  lowerBody: boolean;
}

/** Eye height above the feet for a stance. */
export const eyeHeight = (stance: Stance): number =>
  stance === 'crouch' ? BODY.crouchEyeHeight : BODY.standEyeHeight;

/** Collision capsule height for a stance. */
export const bodyHeight = (stance: Stance): number =>
  stance === 'crouch' ? BODY.crouchHeight : BODY.standHeight;

/** Eye position of a player (feet + eye height). */
export function eyePos(s: Pick<PlayerState, 'pos' | 'stance'>, out: V3 = { x: 0, y: 0, z: 0 }): V3 {
  out.x = s.pos.x;
  out.y = s.pos.y + eyeHeight(s.stance);
  out.z = s.pos.z;
  return out;
}

/** Hitboxes for a player standing with feet at `pos` in `stance`. */
export function hitboxesAt(pos: V3, stance: Stance): Hitboxes {
  const h = HITBOX[stance];
  return {
    headCenter: { x: pos.x, y: pos.y + h.headCenterY, z: pos.z },
    headRadius: h.headRadius,
    bodyA: { x: pos.x, y: pos.y + h.bodyRadius, z: pos.z },
    bodyB: { x: pos.x, y: pos.y + h.bodyTop - h.bodyRadius, z: pos.z },
    bodyRadius: h.bodyRadius,
    legTopY: pos.y + h.legTop,
    chestBottomY: pos.y + h.chestBottom,
  };
}

export const hitboxesOf = (s: Pick<PlayerState, 'pos' | 'stance'>): Hitboxes =>
  hitboxesAt(s.pos, s.stance);

/**
 * First hitbox a ray (unit `dir`) hits within `maxDist`, or null. Headshot = the head sphere is hit first
 * (doc 08). Compare `dist` against the world raycast to decide whether a wall blocks the shot.
 */
export function raycastHitboxes(
  origin: V3,
  dir: V3,
  hb: Hitboxes,
  maxDist: number,
): HitboxHit | null {
  const head = raySphere(origin, dir, hb.headCenter, hb.headRadius);
  const body = rayCapsule(origin, dir, hb.bodyA, hb.bodyB, hb.bodyRadius);
  const headOk = head !== null && head <= maxDist;
  const bodyOk = body !== null && body <= maxDist;
  if (headOk && (!bodyOk || head <= body!))
    return { dist: head, headshot: true, legshot: false, lowerBody: false };
  if (bodyOk) {
    const impactY = origin.y + dir.y * body!;
    return {
      dist: body!,
      headshot: false,
      legshot: impactY < hb.legTopY,
      lowerBody: impactY < hb.chestBottomY,
    };
  }
  return null;
}

/**
 * Melee sphere sweep (doc 08: 2 m from the eye, no headshot multiplier). Returns the approximate distance
 * from `origin` to the target if the swept sphere touches either hitbox, else null.
 */
export function meleeSweepHits(
  origin: V3,
  dir: V3,
  hb: Hitboxes,
  rangeM: number = MELEE.rangeM,
  sweepRadiusM: number = MELEE.sweepRadiusM,
): number | null {
  const end = {
    x: origin.x + dir.x * rangeM,
    y: origin.y + dir.y * rangeM,
    z: origin.z + dir.z * rangeM,
  };
  const headR = hb.headRadius + sweepRadiusM;
  const bodyR = hb.bodyRadius + sweepRadiusM;
  const touchesHead = pointSegmentDistSq(hb.headCenter, origin, end) <= headR * headR;
  const touchesBody = segmentSegmentDistSq(origin, end, hb.bodyA, hb.bodyB) <= bodyR * bodyR;
  if (!touchesHead && !touchesBody) return null;
  const dx = hb.headCenter.x - origin.x;
  const dz = hb.headCenter.z - origin.z;
  return Math.hypot(dx, dz);
}
