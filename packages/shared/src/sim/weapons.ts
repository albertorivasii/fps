// Weapon state machine (docs 07, 08, 09). Deterministic: every timer is an absolute server tick, and
// spread/recoil come from the seeded RNG `hash(playerId, shotIndex)` (doc 03).
import { HANDLING, LOOK, MELEE, SPREAD, TICK_DT, WEAPONS, secToTicks } from '../config';
import { CROUCH } from '../config/player';
import type { WeaponId, WeaponStats } from '../config/weapons';
import { Button, hasButton, pressed } from '../protocol/buttons';
import { clamp, lerp, moveToward } from '../math/geom';
import { shotRng } from '../math/rng';
import { DEG2RAD, v3, viewDir } from '../math/vec3';
import type { V3 } from '../math/vec3';
import { eyePos } from './hitbox';
import { heldWeapon } from './state';
import type {
  ActiveSlot,
  AmmoState,
  InputCmd,
  PlayerState,
  ShotFired,
  WeaponStepResult,
} from './types';

/** Fire interval per weapon in whole ticks (AR 6, SMG 4, pistol 9, sniper 66 at 60 Hz). */
export const FIRE_INTERVAL_TICKS: Record<WeaponId, number> = {
  sniper: Math.max(1, secToTicks(WEAPONS.sniper.fireIntervalSec)),
  ar: Math.max(1, secToTicks(WEAPONS.ar.fireIntervalSec)),
  smg: Math.max(1, secToTicks(WEAPONS.smg.fireIntervalSec)),
  pistol: Math.max(1, secToTicks(WEAPONS.pistol.fireIntervalSec)),
};
export const SWAP_TICKS = secToTicks(HANDLING.swapSec);
export const SPRINT_OUT_TICKS = secToTicks(HANDLING.sprintOutSec);
/** D101a: early semi/bolt presses within this many ticks of ready are kept (6 at 60 Hz). */
export const FIRE_BUFFER_TICKS = secToTicks(HANDLING.fireBufferSec);
export const MELEE_COOLDOWN_TICKS = secToTicks(MELEE.cooldownSec);
export const reloadTicks = (w: WeaponId): number => secToTicks(WEAPONS[w].reloadSec);

/** Horizontal speed above which the "moving" spread multiplier applies (proposed by track C). */
export const SPREAD_MOVING_SPEED = 1.0;

const MAX_PITCH = LOOK.maxPitchDeg * DEG2RAD;

/** Ammo of the gun in hand. */
export const activeAmmo = (s: PlayerState): AmmoState =>
  s.weapon.active === 'pistol' ? s.weapon.pistolAmmo : s.weapon.primaryAmmo;

const slotAmmo = (s: PlayerState, slot: ActiveSlot): AmmoState =>
  slot === 'pistol' ? s.weapon.pistolAmmo : s.weapon.primaryAmmo;

const otherSlot = (slot: ActiveSlot): ActiveSlot => (slot === 'pistol' ? 'primary' : 'pistol');

export const isReloading = (s: PlayerState): boolean => s.weapon.reloadEndTick !== null;

/**
 * Current spread cone (max deviation from center, degrees) for the next shot of the held gun.
 * Base = hipfire→ADS by `adsT`; ×crouch; ×moving or ×airborne; ×sustained-fire growth (capped).
 * The client uses this for the spread-reactive crosshair.
 */
export function currentSpreadDeg(s: PlayerState): number {
  const stats: WeaponStats = WEAPONS[heldWeapon(s)];
  const w = s.weapon;
  let spread = lerp(stats.hipSpreadDeg, stats.adsSpreadDeg, w.adsT);
  if (s.stance === 'crouch') spread *= CROUCH.hipSpreadMult;
  if (!s.grounded && s.ladder < 0) spread *= SPREAD.airborneMult;
  else if (Math.hypot(s.vel.x, s.vel.z) > SPREAD_MOVING_SPEED)
    spread *= stats.spreadMovingMult ?? SPREAD.movingMult;
  const growth = stats.spreadPerShotGrowth ?? SPREAD.perShotGrowth;
  spread *= Math.min(1 + growth * w.burstCount, SPREAD.maxShotGrowthMult);
  return spread;
}

/**
 * Direction of one shot: the aim direction (`yaw`/`pitch`, radians) deviated by a seeded point inside a
 * cone of `spreadDeg`. The same (playerId, shotIndex) always gives the same direction.
 */
export function shotDirection(
  playerId: number,
  shotIndex: number,
  yaw: number,
  pitch: number,
  spreadDeg: number,
  out: V3 = v3(),
): V3 {
  const fwd = viewDir(yaw, pitch);
  if (spreadDeg <= 0) return Object.assign(out, fwd);
  const rng = shotRng(playerId, shotIndex, 0);
  const r = Math.tan(spreadDeg * DEG2RAD * Math.sqrt(rng.next()));
  const theta = 2 * Math.PI * rng.next();
  // Right = (cos yaw, 0, -sin yaw); up = right × fwd.
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  const ux = -rz * fwd.y;
  const uy = rz * fwd.x - rx * fwd.z;
  const uz = rx * fwd.y;
  const a = r * Math.cos(theta);
  const b = r * Math.sin(theta);
  const dx = fwd.x + rx * a + ux * b;
  const dy = fwd.y + uy * b;
  const dz = fwd.z + rz * a + uz * b;
  const len = Math.hypot(dx, dy, dz);
  out.x = dx / len;
  out.y = dy / len;
  out.z = dz / len;
  return out;
}

/** Yaw/pitch the shot is aimed at: view + current recoil offset (pitch clamped to ±89°). */
export function aimAngles(s: PlayerState): { yaw: number; pitch: number } {
  return {
    yaw: s.yaw + s.weapon.recoilYaw,
    pitch: clamp(s.pitch + s.weapon.recoilPitch - s.weapon.recoilFold, -MAX_PITCH, MAX_PITCH),
  };
}

/**
 * Recoil offset (radians) the camera adds to the player's look angles, so the screen centre is where
 * the next shot goes (`aimAngles`). A pending `recoilFold` is left out: the client has already moved
 * it into its look pitch.
 */
export function viewRecoil(s: PlayerState): { yaw: number; pitch: number } {
  const w = s.weapon;
  return { yaw: w.recoilYaw, pitch: w.recoilPitch - w.recoilFold };
}

function startSwap(s: PlayerState, to: ActiveSlot, tick: number): void {
  const w = s.weapon;
  w.active = to;
  w.swapEndTick = tick + SWAP_TICKS;
  w.reloadEndTick = null; // reloads cancel on swap, ammo kept (doc 08)
  w.burstCount = 0;
}

/**
 * Advances the weapon state machine by one input at server tick `tick`. Deterministic. Mutates `state`.
 * Run it after `stepMovement` for the same input (it reads `sprinting`, `mantle`, `ladder`, `stance`,
 * `grounded`, `vel`, and the new `yaw`/`pitch`). Reads `prevButtons` for edge detection but never
 * updates it. Client and server should call only `stepPlayer`, which runs both and then sets it.
 *
 * Covers: fire timing per fire mode (auto / semi / bolt), ammo, reload (R or empty mag; cancelled by
 * sprint, swap, mantle), ADS progress, primary <-> pistol swap, sprint-out delay, no firing on ladders
 * or while mantling, melee cooldown, auto-swap when out of all ammo, and ending spawn protection on fire.
 * Spread and recoil are seeded with `hash(state.id, shotIndex)` from math/rng.ts.
 */
export function stepWeapon(state: PlayerState, input: InputCmd, tick: number): WeaponStepResult {
  const res: WeaponStepResult = {
    shots: [],
    melee: false,
    reloadStarted: false,
    reloadFinished: false,
    swapStarted: false,
  };
  const buttons = input.buttons;
  const prev = state.prevButtons;
  if (!state.alive) return res;

  const w = state.weapon;
  const bodyBusy = state.ladder >= 0 || state.mantle !== null;

  // Recoil the player has pulled down against is not recovered again. `own` is the player's own
  // pitch movement since the last step: a fold from the last step is taken out of both sides.
  const own = state.pitch - w.lastPitch - w.recoilFold;
  w.lastPitch = state.pitch;
  w.recoilPitch -= w.recoilFold;
  w.recoilComp -= w.recoilFold;
  w.recoilFold = 0;
  w.recoilComp = clamp(w.recoilComp - own, 0, Math.max(w.recoilPitch, 0));

  // Timers that finished.
  if (w.swapEndTick !== null && tick >= w.swapEndTick) w.swapEndTick = null;
  if (w.reloadEndTick !== null && tick >= w.reloadEndTick) {
    const ammo = activeAmmo(state);
    const take = Math.min(WEAPONS[heldWeapon(state)].magSize - ammo.mag, ammo.reserve);
    ammo.mag += take;
    ammo.reserve -= take;
    w.reloadEndTick = null;
    res.reloadFinished = true;
  }

  // Sprinting lowers the weapon and cancels reloads; firing needs a sprint-out after it stops.
  if (state.sprinting) {
    w.sprintOutEndTick = Math.max(w.sprintOutEndTick, tick + 1 + SPRINT_OUT_TICKS);
    w.reloadEndTick = null;
  }
  if (state.mantle !== null) w.reloadEndTick = null;

  // Swap: explicit request, or auto-swap when the gun in hand is out of all ammo (doc 09).
  let wantSlot: ActiveSlot | null = null;
  if (pressed(buttons, prev, Button.SwitchWeapon)) wantSlot = otherSlot(w.active);
  if (pressed(buttons, prev, Button.SelectPrimary)) wantSlot = 'primary';
  if (pressed(buttons, prev, Button.SelectPistol)) wantSlot = 'pistol';
  if (wantSlot === null && w.swapEndTick === null) {
    const cur = activeAmmo(state);
    const other = slotAmmo(state, otherSlot(w.active));
    if (cur.mag + cur.reserve === 0 && other.mag + other.reserve > 0)
      wantSlot = otherSlot(w.active);
  }
  if (wantSlot !== null && wantSlot !== w.active) {
    startSwap(state, wantSlot, tick);
    res.swapStarted = true;
  }

  const id = heldWeapon(state);
  const stats = WEAPONS[id];
  const ammo = activeAmmo(state);
  const fireHeld = hasButton(buttons, Button.Fire);
  // Semi/bolt fire on the press edge. A press up to FIRE_BUFFER_TICKS before the gun is ready is kept
  // and fires on the ready tick (D101a); anything that still blocks the shot then drops it.
  let wantsFire = fireHeld;
  if (stats.fireMode !== 'auto') {
    const press = pressed(buttons, prev, Button.Fire);
    if (press && tick < w.nextFireTick && w.nextFireTick - tick <= FIRE_BUFFER_TICKS) {
      w.fireBufferUntilTick = w.nextFireTick;
    }
    wantsFire = press || tick <= w.fireBufferUntilTick;
  }

  // Melee: any weapon held, not on a ladder or mid-mantle. Takes this tick's attack.
  if (pressed(buttons, prev, Button.Melee) && tick >= w.meleeReadyTick && !bodyBusy) {
    res.melee = true;
    w.meleeReadyTick = tick + MELEE_COOLDOWN_TICKS;
    w.reloadEndTick = null;
    w.burstCount = 0;
    state.spawnProtectedUntilTick = Math.min(state.spawnProtectedUntilTick, tick);
  }

  // ADS progress.
  const canAds =
    hasButton(buttons, Button.Ads) && !state.sprinting && !bodyBusy && w.swapEndTick === null;
  w.adsT = moveToward(w.adsT, canAds ? 1 : 0, TICK_DT / stats.adsSec);

  // Reload: R, or trying to fire an empty mag.
  if (
    !res.melee &&
    !state.sprinting &&
    state.mantle === null &&
    w.reloadEndTick === null &&
    w.swapEndTick === null &&
    ammo.mag < stats.magSize &&
    ammo.reserve > 0 &&
    (pressed(buttons, prev, Button.Reload) || (wantsFire && ammo.mag === 0))
  ) {
    w.reloadEndTick = tick + reloadTicks(id);
    w.burstCount = 0;
    res.reloadStarted = true;
  }

  // Fire.
  const canFire =
    !res.melee &&
    wantsFire &&
    ammo.mag > 0 &&
    tick >= w.nextFireTick &&
    tick >= w.sprintOutEndTick &&
    w.swapEndTick === null &&
    w.reloadEndTick === null &&
    !state.sprinting &&
    !bodyBusy;

  if (canFire) {
    const aim = aimAngles(state);
    const spread = currentSpreadDeg(state);
    const shot: ShotFired = {
      weapon: id,
      shotIndex: w.shotIndex,
      origin: eyePos(state),
      dir: shotDirection(state.id, w.shotIndex, aim.yaw, aim.pitch, spread),
    };
    res.shots.push(shot);

    const wobble = shotRng(state.id, w.shotIndex, 1);
    w.recoilPitch += stats.recoilKickDeg * DEG2RAD;
    w.recoilYaw += stats.recoilWobbleDeg * DEG2RAD * wobble.range(-1, 1);

    ammo.mag -= 1;
    w.shotIndex += 1;
    w.burstCount += 1;
    w.nextFireTick = tick + FIRE_INTERVAL_TICKS[id];
    w.fireBufferUntilTick = -1;
    state.spawnProtectedUntilTick = Math.min(state.spawnProtectedUntilTick, tick);
  } else {
    if (!fireHeld || ammo.mag === 0 || w.reloadEndTick !== null) w.burstCount = 0;
  }
  // Recoil recovers toward the original aim: fully once you stop firing, and by
  // recoilRecoverWhileFiringFrac while holding auto fire (D101c), shot ticks included. Only the part
  // the player has not pulled down against recovers; once that is gone the rest is folded away.
  const firingAuto = stats.fireMode === 'auto' && fireHeld && w.burstCount > 0;
  if (!canFire || firingAuto) {
    const frac = firingAuto ? stats.recoilRecoverWhileFiringFrac : 1;
    const step = stats.recoilRecoverDegPerSec * frac * DEG2RAD * TICK_DT;
    w.recoilPitch = moveToward(w.recoilPitch, w.recoilComp, step);
    w.recoilYaw = moveToward(w.recoilYaw, 0, step);
    if (!firingAuto && w.recoilComp > 0 && w.recoilPitch === w.recoilComp)
      w.recoilFold = w.recoilComp;
  }

  return res;
}
