// Throwables (doc 08 "Throwables"): who may throw what, and the launch state of a thrown projectile.
// The flight itself (gravity, sticking, explosions, knife hits) is simulated by the server only.
import { THROW, THROWABLES } from '../config/throwables';
import type { ThrowableKind } from '../config/throwables';
import { secToTicks } from '../config/net';
import { Button, pressed } from '../protocol/buttons';
import { viewDir } from '../math/vec3';
import type { V3 } from '../math/vec3';
import { eyePos } from './hitbox';
import type { InputCmd, PlayerState } from './types';
import { aimAngles } from './weapons';

export const THROW_COOLDOWN_TICKS = secToTicks(THROW.cooldownSec);

/** Carried count of `kind`. */
export const throwableCount = (s: PlayerState, kind: ThrowableKind): number =>
  kind === 'grenade' ? s.weapon.grenades : s.weapon.knives;

/**
 * One input's throw, after `stepWeapon`. Returns the kind thrown, or null. Mutates `state`.
 * A throw happens on the press of ThrowGrenade / ThrowKnife (grenade first if both) when the player
 * is alive, not on a ladder or mantling, has one left, and is past `nextThrowTick`. It cancels a
 * reload in progress (ammo kept, like a swap), blocks the gun for THROW.cooldownSec, and ends spawn
 * protection like firing does.
 */
export function stepThrow(state: PlayerState, input: InputCmd, tick: number): ThrowableKind | null {
  if (!state.alive || state.ladder >= 0 || state.mantle !== null) return null;
  const w = state.weapon;
  if (tick < w.nextThrowTick) return null;
  let kind: ThrowableKind | null = null;
  if (pressed(input.buttons, state.prevButtons, Button.ThrowGrenade) && w.grenades > 0)
    kind = 'grenade';
  else if (pressed(input.buttons, state.prevButtons, Button.ThrowKnife) && w.knives > 0)
    kind = 'knife';
  if (kind === null) return null;
  if (kind === 'grenade') w.grenades -= 1;
  else w.knives -= 1;
  w.nextThrowTick = tick + THROW_COOLDOWN_TICKS;
  w.nextFireTick = Math.max(w.nextFireTick, tick + THROW_COOLDOWN_TICKS);
  w.reloadEndTick = null;
  w.burstCount = 0;
  w.flameEndTick = Math.min(w.flameEndTick, tick + 1); // hands busy: the flame goes out next tick
  state.spawnProtectedUntilTick = Math.min(state.spawnProtectedUntilTick, tick);
  return kind;
}

/**
 * Where a throw starts and how fast it goes: from the eye, along the aim (view + recoil, so it goes
 * where the crosshair is), at the kind's speed plus THROW.inheritVelocity of the thrower's velocity.
 */
export function throwLaunch(s: PlayerState, kind: ThrowableKind): { pos: V3; vel: V3 } {
  const aim = aimAngles(s);
  const dir = viewDir(aim.yaw, aim.pitch);
  const speed = THROWABLES[kind].speedMps;
  const k = THROW.inheritVelocity;
  return {
    pos: eyePos(s),
    vel: {
      x: dir.x * speed + s.vel.x * k,
      y: dir.y * speed + s.vel.y * k,
      z: dir.z * speed + s.vel.z * k,
    },
  };
}
