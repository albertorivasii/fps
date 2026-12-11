// Player movement (doc 07, D18): walk, sprint, crouch, slide, jump, jetpack, air control, step-up,
// mantle, ladders.
// Deterministic for a given engine: fixed dt, no clocks, no Math.random. Rapier's kinematic character
// controller resolves collisions; small cross-browser float drift is corrected by reconciliation (doc 03).
import { BODY, JETPACK, LADDER, LOOK, MANTLE, MOVEMENT, WEAPONS, secToTicks } from '../config';
import { Button, hasButton, pressed } from '../protocol/buttons';
import { clamp, lerp } from '../math/geom';
import { DEG2RAD, cloneV3 } from '../math/vec3';
import type { V3 } from '../math/vec3';
import {
  RAPIER,
  WORLD_QUERY_FLAGS,
  WORLD_QUERY_GROUPS,
  capsuleBlocked,
  capsuleCenter,
  ladderAt,
  raycastWorld,
} from './physics';
import type { PhysicsWorld } from './physics';
import { JET_FUEL_TICKS, heldWeapon, weaponCanAds } from './state';
import type { InputCmd, PlayerState } from './types';

/**
 * Input axes (convention set by track C): `moveX` +127 = strafe right, `moveZ` +127 = forward.
 * Values are scaled to [-1, 1]; a diagonal longer than 1 is normalized.
 */
export const MOVE_AXIS_MAX = 127;

export const MANTLE_TICKS = secToTicks(MANTLE.durationSec);
export const VAULT_TICKS = secToTicks(MANTLE.vaultDurationSec);
const MAX_PITCH = LOOK.maxPitchDeg * DEG2RAD;
const SPRINT_COS = Math.cos(MOVEMENT.sprintMaxAngleDeg * DEG2RAD);
/** Distances ahead of the capsule surface probed for a mantle ledge. */
const MANTLE_PROBES = [0.15, 0.35, 0.6];
/** Facing the wall within this angle lets you grab a ladder. */
const LADDER_GRAB_COS = Math.cos(60 * DEG2RAD);
/** Upward kick when jumping off a ladder (proposed by track C). */
const LADDER_JUMP_UP = 2;
/** Horizontal movement below this fraction of the requested amount counts as blocked by a wall. */
const BLOCKED_RATIO = 0.98;
/** Pushed up by more than this (m) in one step: the controller is climbing a step, not hitting a wall. */
const CLIMB_EPS = 1e-4;
/** Small lift used when testing a capsule placed on a surface, so touching the floor isn't "blocked". */
const SKIN = 0.02;
export const SLIDE_TICKS = secToTicks(MOVEMENT.slideMaxSec);
export const SLIDE_COOLDOWN_TICKS = secToTicks(MOVEMENT.slideCooldownSec);
const SLIDE_STEER = MOVEMENT.slideSteerDegPerSec * DEG2RAD;
export const JET_RECHARGE_DELAY_TICKS = secToTicks(JETPACK.rechargeDelaySec);

/** Horizontal forward and right unit vectors for a yaw (yaw 0 looks toward -z, +yaw turns left). */
export function yawBasis(yaw: number): { fx: number; fz: number; rx: number; rz: number } {
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  return { fx: -s, fz: -c, rx: c, rz: -s };
}

/** Normalized move axes from the input (length ≤ 1). */
export function moveAxes(input: InputCmd): { x: number; z: number } {
  let x = clamp((input.moveX | 0) / MOVE_AXIS_MAX, -1, 1);
  let z = clamp((input.moveZ | 0) / MOVE_AXIS_MAX, -1, 1);
  const len = Math.hypot(x, z);
  if (len > 1) {
    x /= len;
    z /= len;
  }
  return { x, z };
}

/**
 * Move axes scaled by direction: strafing and backpedalling are slower than moving forward
 * (MOVEMENT.strafeSpeedMult / backSpeedMult). Diagonals land on the ellipse between them.
 */
export function directionalAxes(axes: { x: number; z: number }): { x: number; z: number } {
  return {
    x: axes.x * MOVEMENT.strafeSpeedMult,
    z: axes.z < 0 ? axes.z * MOVEMENT.backSpeedMult : axes.z,
  };
}

/**
 * Top forward ground speed for the current state (stance, sprint, held weapon, ADS). `aimedSprint`:
 * Sprint is held while aiming (s17): sprint speed with `adsSprintSpeedMult` instead of `adsSpeedMult`.
 */
export function targetSpeed(s: PlayerState, aimedSprint = false): number {
  const base =
    s.sprinting || aimedSprint
      ? MOVEMENT.sprintSpeed
      : s.stance === 'crouch'
        ? MOVEMENT.crouchSpeed
        : MOVEMENT.walkSpeed;
  const ads = aimedSprint ? MOVEMENT.adsSprintSpeedMult : MOVEMENT.adsSpeedMult;
  return base * WEAPONS[heldWeapon(s)].moveSpeedMult * lerp(1, ads, s.weapon.adsT);
}

/**
 * Moves horizontal velocity toward `(tx, tz)` by at most `maxDelta` (vector move-toward). Used to stop
 * on the ground (no key held) and to steer in the air.
 */
export function accelerate(vel: V3, tx: number, tz: number, maxDelta: number): void {
  const dx = tx - vel.x;
  const dz = tz - vel.z;
  const d = Math.hypot(dx, dz);
  if (d <= maxDelta || d < 1e-9) {
    vel.x = tx;
    vel.z = tz;
  } else {
    vel.x += (dx / d) * maxDelta;
    vel.z += (dz / d) * maxDelta;
  }
}

/**
 * Ground movement toward the wish velocity `(tx, tz)`; `(0, 0)` when no key is held (doc 07). The
 * change needed is split along the current velocity:
 *  - slowing down (letting go, turning away, reversing, leaving sprint): braked at `friction`.
 *  - speeding up, and everything sideways to the current velocity: at `accel`.
 * The two run at once, so a turn sheds the old direction as fast as letting go would, instead of
 * carrying it through an arc. A reversal brakes to a stop before it speeds up the other way.
 * Splitting along the velocity (not the wish direction) keeps wall slides intact: pushing diagonally
 * into a wall leaves the velocity along the wall alone.
 */
export function groundMove(
  vel: V3,
  tx: number,
  tz: number,
  accel: number,
  friction: number,
  dt: number,
): void {
  const gain = accel * dt;
  const speed = Math.hypot(vel.x, vel.z);
  if (speed < 1e-9) {
    accelerate(vel, tx, tz, gain);
    return;
  }
  const ux = vel.x / speed;
  const uz = vel.z / speed;
  const ex = tx - vel.x;
  const ez = tz - vel.z;
  const along = ex * ux + ez * uz;
  const sx = ex - along * ux;
  const sz = ez - along * uz;
  const side = Math.hypot(sx, sz);
  const alongStep = along >= 0 ? Math.min(along, gain) : -Math.min(-along, friction * dt, speed);
  const sideK = side > gain ? gain / side : 1;
  if (alongStep === along && sideK === 1) {
    vel.x = tx;
    vel.z = tz;
  } else {
    vel.x += ux * alongStep + sx * sideK;
    vel.z += uz * alongStep + sz * sideK;
  }
}

/** Runs the character controller for a desired translation and applies the result to the state. */
function moveCharacter(
  s: PlayerState,
  w: PhysicsWorld,
  dx: number,
  dy: number,
  dz: number,
  dt: number,
): void {
  const col = w.capsules[s.stance];
  const sweep = (x: number, y: number, z: number) => {
    col.setTranslation(capsuleCenter(s.pos, s.stance));
    w.controller.computeColliderMovement(col, { x, y, z }, WORLD_QUERY_FLAGS, WORLD_QUERY_GROUPS);
    const c = w.controller.computedMovement();
    return { x: c.x, y: c.y, z: c.z, grounded: w.controller.computedGrounded() };
  };
  let m = sweep(dx, dy, dz);
  // Rising while pushing into a wall (a jump or jetpack thrust, s20): the capsule's rounded top can
  // catch the wall's top edge, which then acts like a ceiling and pins you just under the lip. If
  // going straight up gets further, it was a lip, not a ceiling: rise first, then move across.
  if (dy > 1e-6 && m.y < dy - 1e-4 && (dx !== 0 || dz !== 0)) {
    const up = sweep(0, dy, 0);
    if (up.y > m.y + 1e-4) {
      s.pos.y += up.y;
      const across = sweep(dx, 0, dz);
      m = { x: across.x, y: up.y + across.y, z: across.z, grounded: across.grounded };
      s.pos.y -= up.y;
    }
  }
  s.pos.x += m.x;
  s.pos.y += m.y;
  s.pos.z += m.z;
  s.grounded = m.grounded;

  if (s.grounded && s.vel.y < 0) s.vel.y = 0;
  // Bumped a ceiling: only when the capsule really can't go higher from here (a wall's edge that
  // grazed it is not a ceiling and must not kill a jump or jetpack thrust, s20).
  if (
    dy > 0 &&
    m.y < dy - 1e-4 &&
    capsuleBlocked(w, { x: s.pos.x, y: s.pos.y + (dy - m.y), z: s.pos.z }, s.stance)
  )
    s.vel.y = Math.min(s.vel.y, 0);
  // Blocked horizontally: keep only the velocity that actually happened (slides along walls).
  // Resting on the floor the controller can return a hair less than asked (skin correction); that is
  // not a wall, and feeding it back into the velocity would bleed speed every tick.
  const want = Math.hypot(dx, dz);
  const got = Math.hypot(m.x, m.z);
  if (want > 1e-9 && got < want * BLOCKED_RATIO && !(m.y > dy + CLIMB_EPS)) {
    s.vel.x = m.x / dt;
    s.vel.z = m.z / dt;
  }
}

/** Standing spot on top of a ledge in front of the player, or null (doc 07 mantle rules). */
function findMantleTarget(s: PlayerState, w: PhysicsWorld): V3 | null {
  const { fx, fz } = yawBasis(s.yaw);
  for (const ahead of MANTLE_PROBES) {
    const d = BODY.capsuleRadius + ahead;
    const top = s.pos.y + MANTLE.maxHeight + 0.05;
    const origin = { x: s.pos.x + fx * d, y: top, z: s.pos.z + fz * d };
    const hit = raycastWorld(
      w,
      origin,
      { x: 0, y: -1, z: 0 },
      MANTLE.maxHeight + 0.05 - MANTLE.minHeight,
    );
    if (!hit || hit.dist <= 0 || hit.normal.y < 0.7) continue;
    const ledge = hit.point.y;
    const h = ledge - s.pos.y;
    if (h < MANTLE.minHeight || h > MANTLE.maxHeight) continue;
    const to = { x: origin.x, y: ledge + SKIN, z: origin.z };
    if (capsuleBlocked(w, to, 'stand')) continue;
    // Room to rise straight up before moving over the ledge.
    if (capsuleBlocked(w, { x: s.pos.x, y: ledge + SKIN, z: s.pos.z }, s.stance)) continue;
    return to;
  }
  return null;
}

/** Heights above the feet that window probes start from, top down, 0.2 m apart (< windowMinOpening). */
const WINDOW_STARTS: number[] = [];
for (let h = MANTLE.maxHeight + 0.05; h > MANTLE.minHeight; h -= 0.2) WINDOW_STARTS.push(h);
/** How far past the far face of the sill the landing spot is tried (beyond the capsule radius). */
const WINDOW_LANDINGS = [0.1, 0.35];
/** Sill faces are probed this far below the sill top. */
const SILL_FACE_DROP = 0.03;

/** True when a box (half extents along right, up, forward) turned to `yaw` overlaps map geometry. */
function boxBlocked(
  w: PhysicsWorld,
  center: V3,
  yaw: number,
  hx: number,
  hy: number,
  hz: number,
): boolean {
  const rot = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
  return (
    w.rapier.intersectionWithShape(
      center,
      rot,
      new RAPIER.Cuboid(hx, hy, hz),
      WORLD_QUERY_FLAGS,
      WORLD_QUERY_GROUPS,
    ) !== null
  );
}

/** Sill top in reach at (x, z): first floor-like hit 0.5-1.6 m above the feet, probed top down. */
function sillTop(s: PlayerState, w: PhysicsWorld, x: number, z: number): number | null {
  for (const start of WINDOW_STARTS) {
    const hit = raycastWorld(
      w,
      { x, y: s.pos.y + start, z },
      { x: 0, y: -1, z: 0 },
      start - MANTLE.minHeight,
    );
    // dist 0: the probe started inside the wall or lintel; try lower.
    if (!hit || hit.dist <= 0 || hit.normal.y < 0.7) continue;
    const h = hit.point.y - s.pos.y;
    if (h >= MANTLE.minHeight && h <= MANTLE.maxHeight) return hit.point.y;
  }
  return null;
}

/**
 * Window vault (MANTLE.window*): a thin sill in reach with a gap above it at least
 * `windowMinOpening` tall and a capsule wide, and floor on the far side where a crouched capsule
 * fits. Returns the landing spot and the feet height over the sill, or null. Only tried when the
 * ledge mantle finds no standing room.
 */
function findWindowTarget(s: PlayerState, w: PhysicsWorld): { to: V3; over: number } | null {
  const { fx, fz, rx, rz } = yawBasis(s.yaw);
  const r = BODY.capsuleRadius;
  /** Point `d` ahead and `side` to the right of the player, at height y. */
  const at = (d: number, y: number, side = 0): V3 => ({
    x: s.pos.x + fx * d + rx * side,
    y,
    z: s.pos.z + fz * d + rz * side,
  });
  const fwd = { x: fx, y: 0, z: fz };
  const back = { x: -fx, y: 0, z: -fz };
  for (const ahead of MANTLE_PROBES) {
    const d = r + ahead;
    const probe = at(d, 0);
    const ledge = sillTop(s, w, probe.x, probe.z);
    if (ledge === null) continue;
    const faceY = ledge - SILL_FACE_DROP;
    // Near face of the sill, straight ahead.
    const near = raycastWorld(w, at(0, faceY), fwd, d + 0.05);
    if (!near || near.dist <= 0) continue;
    // Far face: a ray back toward the player from just past the deepest allowed sill. Starting inside
    // solid (dist 0) means the wall is too thick or something stands right behind it.
    const reach = MANTLE.windowMaxDepth + 0.05;
    const backHit = raycastWorld(w, at(near.dist + reach, faceY), back, reach);
    if (!backHit || backHit.dist <= 0) continue;
    const far = near.dist + reach - backHit.dist;
    if (far - near.dist > MANTLE.windowMaxDepth + 1e-6) continue;
    const over = ledge + SKIN;
    const gapH = MANTLE.windowMinOpening / 2;
    // Line up with the gap: find the jambs either side (over the middle of the sill) and shift the
    // path sideways so a capsule clears both.
    const mid = at((near.dist + far) / 2, ledge + gapH);
    const side = (dir: 1 | -1): number =>
      raycastWorld(w, mid, { x: rx * dir, y: 0, z: rz * dir }, 2 * r)?.dist ?? 2 * r;
    const right = side(1);
    const left = side(-1);
    if (right + left < 2 * r + 0.02) continue;
    const shift = right < r + 0.01 ? right - r - 0.01 : left < r + 0.01 ? r + 0.01 - left : 0;
    for (const extra of WINDOW_LANDINGS) {
      const landD = far + r + extra;
      const top = over + 0.3;
      const floor = raycastWorld(
        w,
        at(landD, top, shift),
        { x: 0, y: -1, z: 0 },
        top - (ledge - MANTLE.windowMaxDrop),
      );
      if (!floor || floor.dist <= 0 || floor.normal.y < 0.7) continue;
      const to = at(landD, floor.point.y + SKIN, shift);
      if (capsuleBlocked(w, to, 'crouch')) continue;
      // The gap: from the near face to the landing spot, a capsule wide, windowMinOpening tall.
      const len = (landD - near.dist) / 2;
      const center = at(near.dist + len, ledge + gapH, shift);
      if (boxBlocked(w, center, s.yaw, r, gapH - 0.005, len)) continue;
      return { to, over };
    }
  }
  return null;
}

/** Stands up if a standing capsule fits here. */
function standIfRoom(s: PlayerState, w: PhysicsWorld): void {
  if (!capsuleBlocked(w, { x: s.pos.x, y: s.pos.y + SKIN, z: s.pos.z }, 'stand'))
    s.stance = 'stand';
}

/** Starts a slide: crouched, not sprinting, `slideBoost` added along the current ground velocity. */
function startSlide(s: PlayerState): void {
  const speed = Math.hypot(s.vel.x, s.vel.z);
  const boosted = Math.max(speed, Math.min(speed + MOVEMENT.slideBoost, MOVEMENT.slideMaxSpeed));
  const k = boosted / speed;
  s.vel.x *= k;
  s.vel.z *= k;
  s.slideTicks = SLIDE_TICKS;
  s.stance = 'crouch';
  s.sprinting = false;
}

/** Ends a slide (any reason) and starts the cooldown. Velocity and stance are left as they are. */
function endSlide(s: PlayerState): void {
  if (s.slideTicks <= 0) return;
  s.slideTicks = 0;
  s.slideCooldownTicks = SLIDE_COOLDOWN_TICKS;
}

/**
 * One grounded slide step: the velocity turns toward the wish direction by at most
 * `slideSteerDegPerSec`, loses `slideFriction` m/s per second, and the slide ends below
 * `slideEndSpeed` or when its time runs out.
 */
function slideMove(s: PlayerState, wishX: number, wishZ: number, dt: number): void {
  const speed = Math.hypot(s.vel.x, s.vel.z);
  let ang = Math.atan2(s.vel.x, s.vel.z);
  if (Math.hypot(wishX, wishZ) > 1e-6) {
    let d = Math.atan2(wishX, wishZ) - ang;
    d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
    ang += clamp(d, -SLIDE_STEER * dt, SLIDE_STEER * dt);
  }
  const next = Math.max(0, speed - MOVEMENT.slideFriction * dt);
  s.vel.x = Math.sin(ang) * next;
  s.vel.z = Math.cos(ang) * next;
  // endSlide (cooldown) must see the slide still running, so the timeout ends it before the count
  // reaches 0 rather than after (s12: with D166 numbers the end speed always came first).
  if (s.slideTicks <= 1 || next < MOVEMENT.slideEndSpeed) endSlide(s);
  else s.slideTicks--;
}

/**
 * Jetpack thrust start (JETPACK, s18): a fresh jump press in the air, with fuel and the feet below
 * the world's jet ceiling. A fall stops at once. `jetTicks` then counts the ticks the thrust has been
 * held (capped at a byte); it runs in `jetThrust` while jump stays held.
 */
function startJet(s: PlayerState, ceiling: number): void {
  if (!JETPACK.enabled || s.jetFuel <= 0 || s.pos.y >= ceiling) return;
  s.jetTicks = 1;
  if (s.vel.y < 0) s.vel.y = 0;
}

/**
 * One airborne step of jetpack thrust (instead of gravity). Upward speed is driven toward
 * `riseSpeed` at `thrustAccel`, or toward the speed that coasts exactly up to the ceiling when that is
 * lower; above the target (e.g. right after a jump) gravity brings it down to the target. Above the
 * cap (or out of fuel) the thrust ends until the next press. Burns one tick of fuel and restarts the
 * recharge delay.
 */
function jetThrust(s: PlayerState, ceiling: number, dt: number): void {
  const room = ceiling - s.pos.y;
  if (room > 0 && s.jetFuel > 0) {
    // Room left after this step's rise, so the coast after the thrust never passes the cap.
    const after = Math.max(0, room - JETPACK.riseSpeed * dt);
    const target = Math.min(JETPACK.riseSpeed, Math.sqrt(2 * MOVEMENT.gravity * after));
    s.vel.y =
      s.vel.y < target
        ? Math.min(target, s.vel.y + JETPACK.thrustAccel * dt)
        : Math.max(target, s.vel.y - MOVEMENT.gravity * dt);
    s.jetFuel--;
    s.jetDelayTicks = JET_RECHARGE_DELAY_TICKS;
    s.jetTicks = s.jetFuel > 0 ? Math.min(255, s.jetTicks + 1) : 0;
  } else {
    s.vel.y -= MOVEMENT.gravity * dt;
    s.jetTicks = 0;
  }
}

/**
 * Starts a ledge mantle (ends standing on the ledge) or, with `over`, a window vault (crouched,
 * through the gap, onto the floor beyond).
 */
function startMantle(s: PlayerState, to: V3, tick: number, over?: number): void {
  endSlide(s);
  s.jetTicks = 0;
  const ticks = over === undefined ? MANTLE_TICKS : VAULT_TICKS;
  s.mantle = { startTick: tick, endTick: tick + ticks, from: cloneV3(s.pos), to };
  if (over !== undefined) s.mantle.over = over;
  s.vel.x = s.vel.y = s.vel.z = 0;
  s.grounded = false;
  s.sprinting = false;
  s.ladder = -1;
  s.stance = over === undefined ? 'stand' : 'crouch';
}

/** True while the player is vaulting through a window (crouched mantle; the camera ducks). */
export function isVaulting(s: PlayerState): boolean {
  return s.mantle?.over !== undefined;
}

/**
 * Mantle animation: rise first, then move over the ledge. Ends standing on the ledge.
 * A window vault rises to the sill, moves through the gap at sill height, then drops onto the far
 * floor; it ends crouched, standing up if there is room.
 */
function stepMantle(s: PlayerState, w: PhysicsWorld, tick: number): void {
  const m = s.mantle!;
  const span = Math.max(1, m.endTick - m.startTick);
  const t = clamp((tick - m.startTick) / span, 0, 1);
  if (m.over === undefined) {
    const ty = clamp(t / 0.6, 0, 1);
    const th = clamp((t - 0.3) / 0.7, 0, 1);
    s.pos.x = lerp(m.from.x, m.to.x, th);
    s.pos.y = lerp(m.from.y, m.to.y, ty);
    s.pos.z = lerp(m.from.z, m.to.z, th);
  } else {
    const th = clamp((t - 0.25) / 0.55, 0, 1);
    s.pos.x = lerp(m.from.x, m.to.x, th);
    s.pos.z = lerp(m.from.z, m.to.z, th);
    s.pos.y =
      t < 0.8
        ? lerp(m.from.y, m.over, clamp(t / 0.3, 0, 1))
        : lerp(m.over, m.to.y, clamp((t - 0.8) / 0.2, 0, 1));
  }
  if (tick >= m.endTick) {
    const vault = m.over !== undefined;
    s.pos = cloneV3(m.to);
    s.mantle = null;
    s.grounded = true;
    if (vault) standIfRoom(s, w);
  }
}

function stepLadder(
  s: PlayerState,
  input: InputCmd,
  w: PhysicsWorld,
  dt: number,
  tick: number,
): void {
  const l = w.ladders[s.ladder];
  if (!l) {
    s.ladder = -1;
    return;
  }
  const { z } = moveAxes(input);
  s.sprinting = false;

  if (pressed(input.buttons, s.prevButtons, Button.Jump)) {
    s.ladder = -1;
    s.vel.x = -l.facing.x * LADDER.jumpOffSpeed;
    s.vel.z = -l.facing.z * LADDER.jumpOffSpeed;
    s.vel.y = LADDER_JUMP_UP;
    s.grounded = false;
    return;
  }

  s.vel.x = 0;
  s.vel.z = 0;
  s.vel.y = z * LADDER.climbSpeed;
  moveCharacter(s, w, 0, s.vel.y * dt, 0, dt);
  const onFloor = s.grounded;
  s.grounded = false;

  // Reaching the top auto-mantles onto the platform.
  if (LADDER.autoMantleAtTop && z > 0 && l.top - s.pos.y <= MANTLE.maxHeight * 0.6) {
    const d = BODY.capsuleRadius + 0.35;
    const to = { x: s.pos.x + l.facing.x * d, y: l.top + SKIN, z: s.pos.z + l.facing.z * d };
    if (!capsuleBlocked(w, to, 'stand')) {
      startMantle(s, to, tick);
      return;
    }
  }
  // Climbing down onto the floor, or out of the volume: let go.
  if ((z < 0 && onFloor) || ladderAt(w, s.pos) !== s.ladder) {
    s.ladder = -1;
    s.grounded = onFloor;
    s.vel.y = 0;
  }
}

/**
 * Advances one player's movement by one input. Deterministic. Mutates `state` in place
 * (clone first with `clonePlayerState` if you need the old state, e.g. for prediction replay).
 *
 * Applies: look (yaw/pitch from input, pitch clamped to LOOK.maxPitchDeg), walk/sprint/crouch speeds
 * (with ADS and weapon multipliers, slower sideways and backward), ground accel/friction, the move slow
 * after a landing or a reversal, slides (crouch pressed at a sprint; `slideTicks`/`slideCooldownTicks`
 * count down per step), jump, gravity, air control, step-up, mantle, ladders, and stand-up blocking.
 * Uses only numbers from config/player.ts.
 *
 * `tick` is the server tick this input is simulated at (mantles are timed in absolute ticks, like weapons).
 * Reads `prevButtons` for edge detection but never updates it: only `stepPlayer` does.
 */
export function stepMovement(
  state: PlayerState,
  input: InputCmd,
  world: PhysicsWorld,
  dt: number,
  tick: number,
): void {
  const s = state;
  if (!s.alive) return;
  // Move slow and the slide cooldown recover every step, whatever the player is doing.
  s.moveSlow = Math.max(0, s.moveSlow - MOVEMENT.slowRecoverPerSec * dt);
  if (s.slideTicks <= 0 && s.slideCooldownTicks > 0) s.slideCooldownTicks--;
  // Jetpack fuel refills on the ground, a ladder or a mantle (after the delay set by the last thrust).
  if (s.grounded || s.ladder >= 0 || s.mantle) {
    s.jetTicks = 0;
    if (s.jetDelayTicks > 0) s.jetDelayTicks--;
    else s.jetFuel = Math.min(JET_FUEL_TICKS, s.jetFuel + JETPACK.rechargePerTick);
  }
  if (Number.isFinite(input.yaw)) s.yaw = input.yaw;
  if (Number.isFinite(input.pitch)) s.pitch = clamp(input.pitch, -MAX_PITCH, MAX_PITCH);

  if (s.mantle) {
    s.sprinting = false;
    stepMantle(s, world, tick);
    return;
  }

  const buttons = input.buttons;
  const jumpPressed = pressed(buttons, s.prevButtons, Button.Jump);
  const jumpHeld = hasButton(buttons, Button.Jump);
  const axes = moveAxes(input);

  // Slide: press crouch while sprinting on the ground, fast enough, off cooldown. The slide runs on
  // its own after that (crouch needn't be held); a second crouch press cancels it (D166): you stand
  // up if there's room and go straight back to sprint speed. Leaving the ground ends it (a jump ends it below,
  // keeping the momentum).
  const crouchHeld = hasButton(buttons, Button.Crouch);
  let crouchPressed = pressed(buttons, s.prevButtons, Button.Crouch);
  let slideCancelled = false;
  if (s.slideTicks > 0 && (!s.grounded || s.ladder >= 0)) endSlide(s);
  else if (s.slideTicks > 0 && crouchPressed) {
    endSlide(s);
    slideCancelled = true;
    crouchPressed = false; // the press was spent on the cancel, not on crouching
  } else if (
    crouchPressed &&
    s.slideTicks <= 0 &&
    s.slideCooldownTicks <= 0 &&
    s.sprinting &&
    s.grounded &&
    s.ladder < 0 &&
    Math.hypot(s.vel.x, s.vel.z) >= MOVEMENT.slideMinSpeed
  ) {
    startSlide(s);
  }

  // Stance: crouch is held; standing up needs headroom. Pressing sprint stands you up, and holding
  // sprint keeps a held crouch from pulling you back down (no flicker with both held); only a crouch
  // press crouches you while sprint is held. A slide holds the crouch.
  const sprintHeld = hasButton(buttons, Button.Sprint);
  if (s.slideTicks > 0) {
    s.stance = 'crouch';
  } else if (slideCancelled) {
    standIfRoom(s, world);
  } else if (
    s.stance === 'stand' &&
    s.ladder < 0 &&
    (crouchPressed || (crouchHeld && !sprintHeld))
  ) {
    s.stance = 'crouch';
  } else if (
    s.stance === 'crouch' &&
    (!crouchHeld || pressed(buttons, s.prevButtons, Button.Sprint))
  ) {
    standIfRoom(s, world);
  }

  if (s.ladder >= 0) {
    stepLadder(s, input, world, dt, tick);
    return;
  }

  const { fx, fz, rx, rz } = yawBasis(s.yaw);

  // Grab a ladder: inside its volume, pushing forward, facing the wall.
  if (axes.z > 0 && !jumpHeld && s.stance === 'stand') {
    const li = ladderAt(world, s.pos);
    const l = world.ladders[li];
    if (l && fx * l.facing.x + fz * l.facing.z >= LADDER_GRAB_COS) {
      s.ladder = li;
      s.sprinting = false;
      s.jetTicks = 0;
      s.vel.x = s.vel.y = s.vel.z = 0;
      s.grounded = false;
      return;
    }
  }

  // Mantle: press jump (or hold it while airborne) facing a 0.5-1.6 m ledge with room on top, or
  // vault through a window (a thin sill under a gap) when there is no room on top.
  if (jumpPressed || (jumpHeld && !s.grounded)) {
    const to = findMantleTarget(s, world);
    if (to) {
      startMantle(s, to, tick);
      return;
    }
    const win = findWindowTarget(s, world);
    if (win) {
      startMantle(s, win.to, tick, win.over);
      return;
    }
  }

  // Sprint: held, standing, moving forward within ±45°. Aiming while sprint is held is an aimed
  // sprint (s17): not `sprinting` (the gun stays up and can fire), but faster than an aimed walk.
  const moveLen = Math.hypot(axes.x, axes.z);
  const sprintPose =
    sprintHeld && s.stance === 'stand' && axes.z > 0 && axes.z >= SPRINT_COS * moveLen - 1e-9;
  const aiming = hasButton(buttons, Button.Ads) && weaponCanAds(heldWeapon(s));
  s.sprinting = sprintPose && !aiming;
  const aimedSprint = sprintPose && aiming;

  const wishing = moveLen > 1e-6;
  const dir = directionalAxes(axes);
  const wishX = rx * dir.x + fx * dir.z;
  const wishZ = rz * dir.x + fz * dir.z;

  if (s.grounded && s.slideTicks > 0) {
    if (jumpPressed) {
      // Slide-jump: the slide's speed is kept; stand up for the jump when there is room.
      endSlide(s);
      standIfRoom(s, world);
      s.vel.y = MOVEMENT.jumpVelocity * (1 - s.moveSlow * MOVEMENT.slowJumpFactor);
      s.grounded = false;
    } else {
      slideMove(s, wishX, wishZ, dt);
    }
  } else if (s.grounded) {
    // A reversal costs top speed for a moment. Checked before the wish speed is computed so the cost
    // applies from the first step, and re-armed until the old velocity is nearly gone.
    if (wishing) {
      const wishLen = Math.hypot(wishX, wishZ);
      const against = -(s.vel.x * wishX + s.vel.z * wishZ) / wishLen;
      if (against > MOVEMENT.reversalMinSpeed)
        s.moveSlow = Math.max(s.moveSlow, MOVEMENT.reversalSlow);
    }
    const speed = targetSpeed(s, aimedSprint) * (1 - s.moveSlow);
    groundMove(
      s.vel,
      wishX * speed,
      wishZ * speed,
      MOVEMENT.groundAccel,
      MOVEMENT.groundFriction,
      dt,
    );
    if (jumpPressed) {
      s.vel.y = MOVEMENT.jumpVelocity * (1 - s.moveSlow * MOVEMENT.slowJumpFactor);
      s.grounded = false;
    }
  } else {
    // Jetpack (s18): a fresh jump press in the air starts thrust, which lasts while jump is held (a
    // mantle, checked above, takes the press first). Holding through the ground jump does nothing.
    if (!jumpHeld) s.jetTicks = 0;
    else if (jumpPressed && s.jetTicks === 0) startJet(s, world.jetCeilingY);
    // Thrusting is never sprinting (s19): the gun stays up, so every gun can aim and fire while flying.
    if (s.jetTicks > 0) s.sprinting = false;
    if (wishing) {
      // Air control steers toward the wish direction at the larger of the ground top speed and the
      // current speed: it never drags a slide-jump or sprint-jump back down to walk speed (s17).
      const wishLen = Math.hypot(wishX, wishZ);
      const hspeed = Math.hypot(s.vel.x, s.vel.z);
      const speed = Math.max(targetSpeed(s, aimedSprint) * (1 - s.moveSlow) * wishLen, hspeed);
      const control = s.jetTicks > 0 ? JETPACK.airControl : MOVEMENT.airControl;
      accelerate(
        s.vel,
        (wishX / wishLen) * speed,
        (wishZ / wishLen) * speed,
        MOVEMENT.groundAccel * control * dt,
      );
    }
  }

  // Standing on the ground: no downward push. Snap-to-ground keeps the player on slopes and steps, and a
  // push into the floor makes Rapier's controller occasionally stop dead on flat ground (grazing contact
  // at the skin). Otherwise gravity is exact for constant acceleration (mid-step velocity), so a jump
  // peaks at 1.0 m.
  if (s.grounded && s.vel.y <= 0) {
    s.vel.y = 0;
    moveCharacter(s, world, s.vel.x * dt, 0, s.vel.z * dt, dt);
    if (!s.grounded) endSlide(s); // slid off a ledge
    return;
  }
  const vy0 = s.vel.y;
  if (s.jetTicks > 0) jetThrust(s, world.jetCeilingY, dt);
  else s.vel.y -= MOVEMENT.gravity * dt;
  const fallSpeed = -s.vel.y;
  moveCharacter(s, world, s.vel.x * dt, ((vy0 + s.vel.y) / 2) * dt, s.vel.z * dt, dt);
  if (s.grounded) s.jetTicks = 0;
  // Landing: momentum is not carried through. Steps, ramps and small drops are below the threshold.
  if (s.grounded && fallSpeed > MOVEMENT.landingMinFallSpeed) {
    s.vel.x *= 1 - MOVEMENT.landingSlow;
    s.vel.z *= 1 - MOVEMENT.landingSlow;
    s.moveSlow = Math.max(s.moveSlow, MOVEMENT.landingSlow);
  }
}
