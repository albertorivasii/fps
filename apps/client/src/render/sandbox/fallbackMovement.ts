// TEMPORARY, client-only stand-in for `stepMovement` while track C's shared sim is still a stub.
// The offline sandbox detects the stub at startup and only then uses this. Delete this file once
// the real sim lands (the sandbox switches over automatically). Never used for netplay.
//
// Approximates doc 07: walk/sprint/crouch/ADS speeds, accel/friction, jump, gravity, air control,
// AABB collision against brushes with 0.4 m step-up, walkable ramps, and ladders. No mantle.
import {
  BODY,
  Button,
  LADDER,
  LOOK,
  MOVEMENT,
  WEAPONS,
  hasButton,
  heldWeapon,
  pressed,
} from '@game/shared';
import type { InputCmd, MapData, PlayerState } from '@game/shared';

const DEG = Math.PI / 180;
const FACING: Record<string, [number, number]> = {
  '+x': [1, 0],
  '-x': [-1, 0],
  '+z': [0, 1],
  '-z': [0, -1],
};

interface Box {
  min: [number, number, number];
  max: [number, number, number];
}

const overlaps = (a: Box, b: Box) =>
  a.min[0] < b.max[0] &&
  a.max[0] > b.min[0] &&
  a.min[1] < b.max[1] &&
  a.max[1] > b.min[1] &&
  a.min[2] < b.max[2] &&
  a.max[2] > b.min[2];

function playerBox(x: number, y: number, z: number, h: number): Box {
  const r = BODY.capsuleRadius;
  return { min: [x - r, y, z - r], max: [x + r, y + h, z + r] };
}

/** Top of the walkable ramp surface under (x, z), or -Infinity. */
export function rampHeight(map: MapData, x: number, z: number): number {
  let best = -Infinity;
  for (const r of map.ramps) {
    const dx = r.to[0] - r.from[0],
      dz = r.to[2] - r.from[2];
    const len2 = dx * dx + dz * dz;
    if (len2 < 1e-9) continue;
    const t = ((x - r.from[0]) * dx + (z - r.from[2]) * dz) / len2;
    if (t < 0 || t > 1) continue;
    const lat = Math.abs((x - r.from[0]) * dz - (z - r.from[2]) * dx) / Math.sqrt(len2);
    if (lat > r.width / 2) continue;
    best = Math.max(best, r.from[1] + (r.to[1] - r.from[1]) * t);
  }
  return best;
}

function blocked(map: MapData, b: Box): boolean {
  for (const br of map.brushes) if (overlaps(b, br)) return true;
  return false;
}

function ladderAt(map: MapData, x: number, y: number, z: number): number {
  for (let i = 0; i < map.ladders.length; i++) {
    const l = map.ladders[i]!;
    const [fx, fz] = FACING[l.facing]!;
    // Volume reaches `depth` out from the wall face, `halfWidth` to each side.
    const cx = l.base[0] - fx * (LADDER.depth / 2),
      cz = l.base[2] - fz * (LADDER.depth / 2);
    const hx = fx !== 0 ? LADDER.depth / 2 : LADDER.halfWidth;
    const hz = fz !== 0 ? LADDER.depth / 2 : LADDER.halfWidth;
    const r = BODY.capsuleRadius;
    if (
      Math.abs(x - cx) <= hx + r &&
      Math.abs(z - cz) <= hz + r &&
      y >= l.base[1] - 0.1 &&
      y <= l.base[1] + l.height
    )
      return i;
  }
  return -1;
}

export function fallbackStepMovement(
  s: PlayerState,
  input: InputCmd,
  map: MapData,
  dt: number,
): void {
  const prev = s.prevButtons;
  s.yaw = input.yaw;
  s.pitch = Math.max(-LOOK.maxPitchDeg * DEG, Math.min(LOOK.maxPitchDeg * DEG, input.pitch));

  // Stance (can't stand up into a ceiling).
  const wantCrouch = hasButton(input.buttons, Button.Crouch);
  if (wantCrouch) s.stance = 'crouch';
  else if (
    s.stance === 'crouch' &&
    !blocked(map, playerBox(s.pos.x, s.pos.y + 0.01, s.pos.z, BODY.standHeight))
  )
    s.stance = 'stand';
  const height = s.stance === 'crouch' ? BODY.crouchHeight : BODY.standHeight;

  const mx = input.moveX / 127,
    mz = input.moveZ / 127;
  const fwdX = -Math.sin(s.yaw),
    fwdZ = -Math.cos(s.yaw);
  const rightX = Math.cos(s.yaw),
    rightZ = -Math.sin(s.yaw);
  let wx = fwdX * mz + rightX * mx,
    wz = fwdZ * mz + rightZ * mx;
  const wl = Math.hypot(wx, wz);
  if (wl > 1) {
    wx /= wl;
    wz /= wl;
  }

  // Ladders: W/S climbs, jump pushes off backward.
  const ladder = ladderAt(map, s.pos.x, s.pos.y, s.pos.z);
  if (s.ladder >= 0 && ladder !== s.ladder) s.ladder = -1;
  if (s.ladder < 0 && ladder >= 0 && mz > 0 && !s.grounded) s.ladder = ladder;
  if (s.ladder < 0 && ladder >= 0 && mz > 0 && s.grounded) {
    const [fx, fz] = FACING[map.ladders[ladder]!.facing]!;
    if (fwdX * fx + fwdZ * fz > 0.5) s.ladder = ladder;
  }
  if (s.ladder >= 0) {
    const l = map.ladders[s.ladder]!;
    const [fx, fz] = FACING[l.facing]!;
    s.sprinting = false;
    if (pressed(input.buttons, prev, Button.Jump)) {
      s.ladder = -1;
      s.vel = { x: -fx * LADDER.jumpOffSpeed, y: 2, z: -fz * LADDER.jumpOffSpeed };
    } else {
      s.vel = { x: 0, y: LADDER.climbSpeed * Math.sign(mz), z: 0 };
      s.pos.y += s.vel.y * dt;
      const top = l.base[1] + l.height;
      if (s.pos.y >= top - 0.05) {
        // Auto-mantle onto the platform.
        s.pos = { x: l.base[0] + fx * 0.5, y: top, z: l.base[2] + fz * 0.5 };
        s.vel = { x: 0, y: 0, z: 0 };
        s.ladder = -1;
        s.grounded = true;
      } else if (s.pos.y <= l.base[1] && mz < 0) {
        s.pos.y = l.base[1];
        s.ladder = -1;
        s.grounded = true;
      }
      s.prevButtons = input.buttons;
      return;
    }
  }

  // Target speed.
  const ads = hasButton(input.buttons, Button.Ads);
  const wantSprint =
    hasButton(input.buttons, Button.Sprint) &&
    s.stance === 'stand' &&
    !ads &&
    mz > 0 &&
    Math.atan2(Math.abs(mx), mz) <= MOVEMENT.sprintMaxAngleDeg * DEG;
  s.sprinting = wantSprint && s.grounded;
  let speed = s.sprinting
    ? MOVEMENT.sprintSpeed
    : s.stance === 'crouch'
      ? MOVEMENT.crouchSpeed
      : MOVEMENT.walkSpeed;
  if (ads) speed *= MOVEMENT.adsSpeedMult;
  speed *= WEAPONS[heldWeapon(s)].moveSpeedMult;

  // Accelerate horizontal velocity toward the wish velocity.
  const tx = wx * speed,
    tz = wz * speed;
  const accel =
    (wl > 0 ? MOVEMENT.groundAccel : MOVEMENT.groundFriction) *
    (s.grounded ? 1 : MOVEMENT.airControl);
  const dvx = tx - s.vel.x,
    dvz = tz - s.vel.z;
  const dv = Math.hypot(dvx, dvz);
  const maxDv = accel * dt * (speed > 0 ? speed / MOVEMENT.walkSpeed : 1);
  if (s.grounded || wl > 0) {
    const k = dv > maxDv ? maxDv / dv : 1;
    s.vel.x += dvx * k;
    s.vel.z += dvz * k;
  }

  if (s.grounded && pressed(input.buttons, prev, Button.Jump)) {
    s.vel.y = MOVEMENT.jumpVelocity;
    s.grounded = false;
  }
  s.vel.y -= MOVEMENT.gravity * dt;

  // Horizontal: move each axis, stepping up low obstacles when grounded.
  for (const axis of ['x', 'z'] as const) {
    const d = s.vel[axis] * dt;
    if (d === 0) continue;
    const next = { ...s.pos, [axis]: s.pos[axis] + d };
    if (!blocked(map, playerBox(next.x, next.y + 0.001, next.z, height))) {
      s.pos[axis] = next[axis];
      continue;
    }
    const up = s.grounded ? MOVEMENT.stepUpHeight : 0;
    if (up > 0 && !blocked(map, playerBox(next.x, next.y + up, next.z, height))) {
      // Stand on top of whatever blocked us (it is at most `up` tall).
      const stepBox = playerBox(next.x, next.y + 0.001, next.z, height);
      let top = s.pos.y;
      for (const br of map.brushes) if (overlaps(stepBox, br)) top = Math.max(top, br.max[1]);
      s.pos[axis] = next[axis];
      s.pos.y = top;
      continue;
    }
    s.vel[axis] = 0;
  }

  // Vertical: brushes, then ramps.
  const dy = s.vel.y * dt;
  const ny = s.pos.y + dy;
  const box = playerBox(s.pos.x, ny, s.pos.z, height);
  let landed = false;
  if (blocked(map, box)) {
    if (dy <= 0) {
      let top = -Infinity;
      for (const br of map.brushes) if (overlaps(box, br)) top = Math.max(top, br.max[1]);
      s.pos.y = top;
      landed = true;
    } else {
      let bottom = Infinity;
      for (const br of map.brushes) if (overlaps(box, br)) bottom = Math.min(bottom, br.min[1]);
      s.pos.y = bottom - height - 0.001;
    }
    s.vel.y = 0;
  } else {
    s.pos.y = ny;
  }
  const rampY = rampHeight(map, s.pos.x, s.pos.z);
  if (
    s.vel.y <= 0 &&
    rampY > -Infinity &&
    s.pos.y <= rampY + (s.grounded ? MOVEMENT.stepUpHeight : 0.05) &&
    s.pos.y >= rampY - 0.6
  ) {
    s.pos.y = rampY;
    s.vel.y = 0;
    landed = true;
  }
  s.grounded = landed;
  s.prevButtons = input.buttons;
}
