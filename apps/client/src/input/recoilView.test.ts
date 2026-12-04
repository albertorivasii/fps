import { describe, expect, it } from 'vitest';
import {
  Button,
  DEG2RAD,
  WEAPONS,
  aimAngles,
  createPlayerState,
  spawnPlayer,
  stepWeapon,
} from '@game/shared';
import type { PlayerState } from '@game/shared';
import { InputState } from './inputState';
import { RecoilView } from './recoilView';

const spawn = (): PlayerState =>
  spawnPlayer(createPlayerState(1, 'ar'), { x: 0, y: 0, z: 0 }, 0, 0);

/** One client tick: sample the look, run the weapon sim, then let the view take the result. */
function tick(p: PlayerState, input: InputState, view: RecoilView, t: number, buttons: number) {
  p.yaw = input.yaw;
  p.pitch = input.pitch;
  const res = stepWeapon(
    p,
    { seq: t, renderTick: t, buttons, yaw: p.yaw, pitch: p.pitch, moveX: 0, moveZ: 0 },
    t,
  );
  p.prevButtons = buttons;
  view.step(p, input);
  return res;
}

describe('RecoilView', () => {
  it('the camera climbs with the recoil: screen centre is where the next shot is aimed', () => {
    const p = spawn();
    const input = new InputState();
    const view = new RecoilView();
    for (let t = 0; t < 60; t++) {
      tick(p, input, view, t, Button.Fire);
      const cam = view.view(input, 1);
      p.pitch = input.pitch;
      expect(cam.pitch).toBeCloseTo(aimAngles(p).pitch, 12);
      expect(cam.yaw).toBeCloseTo(aimAngles(p).yaw, 12);
    }
    // 10 AR shots with the mouse still: the view is 10 kicks above the look input.
    expect(view.view(input, 1).pitch).toBeCloseTo(10 * WEAPONS.ar.recoilKickDeg * DEG2RAD, 9);
    // Half-way between two ticks the camera is half-way too (no stepping at high frame rates).
    const a = view.view(input, 0).pitch;
    const b = view.view(input, 1).pitch;
    expect(view.view(input, 0.5).pitch).toBeCloseTo((a + b) / 2, 12);
  });

  it('with no pull-down the view returns to the start point after the burst', () => {
    const p = spawn();
    const input = new InputState();
    const view = new RecoilView();
    for (let t = 0; t < 60; t++) tick(p, input, view, t, Button.Fire);
    for (let t = 60; t < 200; t++) tick(p, input, view, t, 0);
    expect(view.view(input, 1).pitch).toBe(0);
    expect(input.pitch).toBe(0);
  });

  it('after a pulled-down burst the view stays put and never jumps while recoil settles', () => {
    const p = spawn();
    const input = new InputState();
    const view = new RecoilView();
    const kick = WEAPONS.ar.recoilKickDeg * DEG2RAD;
    // Pull down at 80 % of the climb while firing 10 shots (the pull starts after the first shot).
    for (let t = 0; t < 60; t++) {
      tick(p, input, view, t, Button.Fire);
      input.setLook(input.yaw, input.pitch - (0.8 * kick) / 6);
    }
    const perTick = (WEAPONS.ar.recoilRecoverDegPerSec * DEG2RAD) / 60;
    let last = view.view(input, 1).pitch;
    expect(last).toBeCloseTo(0.2 * 10 * kick, 6);
    for (let t = 60; t < 200; t++) {
      tick(p, input, view, t, 0);
      for (const alpha of [0, 0.5, 1]) {
        const now = view.view(input, alpha).pitch;
        // Only the uncompensated 20 % comes back down, at the recovery rate; no step when the
        // rest is folded into the look pitch.
        expect(Math.abs(now - last)).toBeLessThanOrEqual(perTick + 1e-9);
        last = now;
      }
    }
    // The view is back on the start point; the look input took over what the player pulled down.
    expect(last).toBeCloseTo(0, 6);
    expect(input.pitch).toBeCloseTo(0, 6);
    expect(p.weapon.recoilPitch).toBeCloseTo(0, 12);
  });
});
