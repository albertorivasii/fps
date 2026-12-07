import { describe, expect, it } from 'vitest';
import { Button, LOOK, hasButton } from '@game/shared';
import { DEG_PER_COUNT, InputState, wrapAngle } from './inputState';

const D2R = Math.PI / 180;

describe('InputState', () => {
  it('maps WASD to moveX/moveZ in -127..127', () => {
    const s = new InputState();
    s.press('KeyW');
    s.press('KeyD');
    let cmd = s.sample(0, 0);
    expect(cmd.moveZ).toBe(127);
    expect(cmd.moveX).toBe(127);
    s.press('KeyS');
    s.press('KeyA');
    cmd = s.sample(1, 0);
    expect(cmd.moveZ).toBe(0);
    expect(cmd.moveX).toBe(0);
    s.release('KeyW');
    s.release('KeyD');
    cmd = s.sample(2, 0);
    expect(cmd.moveZ).toBe(-127);
    expect(cmd.moveX).toBe(-127);
  });

  it('sets button bits for held keys and mouse buttons', () => {
    const s = new InputState();
    s.press('Mouse0');
    s.press('ShiftLeft');
    s.press('KeyC');
    const cmd = s.sample(0, 0);
    expect(hasButton(cmd.buttons, Button.Fire)).toBe(true);
    expect(hasButton(cmd.buttons, Button.Sprint)).toBe(true);
    expect(hasButton(cmd.buttons, Button.Crouch)).toBe(true);
    expect(hasButton(cmd.buttons, Button.Jump)).toBe(false);
  });

  it('keeps a tap shorter than one tick for exactly one sample', () => {
    const s = new InputState();
    s.press('Space');
    s.release('Space');
    expect(hasButton(s.sample(0, 0).buttons, Button.Jump)).toBe(true);
    expect(hasButton(s.sample(1, 0).buttons, Button.Jump)).toBe(false);
  });

  it('sends wheel and number keys as one-tick pulses', () => {
    const s = new InputState();
    s.pulse('WheelDown');
    s.press('Digit2');
    const a = s.sample(0, 0);
    expect(hasButton(a.buttons, Button.SwitchWeapon)).toBe(true);
    expect(hasButton(a.buttons, Button.SelectPistol)).toBe(true);
    const b = s.sample(1, 0); // Digit2 still held, but it's a pulse
    expect(hasButton(b.buttons, Button.SwitchWeapon)).toBe(false);
    expect(hasButton(b.buttons, Button.SelectPistol)).toBe(false);
  });

  it('V and mouse 4 melee (D147)', () => {
    for (const code of ['KeyV', 'Mouse4']) {
      const s = new InputState();
      s.press(code);
      expect(hasButton(s.sample(0, 0).buttons, Button.Melee)).toBe(true);
      s.release(code);
      expect(hasButton(s.sample(1, 0).buttons, Button.Melee)).toBe(false);
    }
  });

  it('sends 3 as a one-tick "select the pickup weapon" pulse', () => {
    const s = new InputState();
    s.press('Digit3');
    expect(hasButton(s.sample(0, 0).buttons, Button.SelectSpecial)).toBe(true);
    expect(hasButton(s.sample(1, 0).buttons, Button.SelectSpecial)).toBe(false);
  });

  it('supports ADS and crouch toggle modes', () => {
    const s = new InputState({ adsMode: 'toggle', crouchMode: 'toggle' });
    s.press('Mouse2');
    s.release('Mouse2');
    expect(hasButton(s.sample(0, 0).buttons, Button.Ads)).toBe(true);
    expect(hasButton(s.sample(1, 0).buttons, Button.Ads)).toBe(true);
    s.press('Mouse2');
    s.release('Mouse2');
    expect(hasButton(s.sample(2, 0).buttons, Button.Ads)).toBe(false);
    s.press('KeyC');
    s.release('KeyC');
    expect(hasButton(s.sample(3, 0).buttons, Button.Crouch)).toBe(true);
  });

  it('toggle crouch while sprinting forward is a one-tick pulse (slide start / cancel, D166)', () => {
    const s = new InputState({ crouchMode: 'toggle' });
    s.press('KeyW');
    s.press('ShiftLeft');
    s.press('KeyC'); // starts the slide
    expect(hasButton(s.sample(0, 0).buttons, Button.Crouch)).toBe(true);
    s.release('KeyC');
    expect(hasButton(s.sample(1, 0).buttons, Button.Crouch)).toBe(false); // not latched on
    s.press('KeyC'); // second press: a fresh edge, cancels
    expect(hasButton(s.sample(2, 0).buttons, Button.Crouch)).toBe(true);
    s.release('KeyC');
    expect(hasButton(s.sample(3, 0).buttons, Button.Crouch)).toBe(false);
    // Without sprint the toggle latches as before.
    s.release('ShiftLeft');
    s.press('KeyC');
    s.release('KeyC');
    expect(hasButton(s.sample(4, 0).buttons, Button.Crouch)).toBe(true);
    expect(hasButton(s.sample(5, 0).buttons, Button.Crouch)).toBe(true);
  });

  it('ignores key repeat (no double toggle)', () => {
    const s = new InputState({ crouchMode: 'toggle' });
    s.press('KeyC');
    s.press('KeyC');
    expect(hasButton(s.sample(0, 0).buttons, Button.Crouch)).toBe(true);
  });

  it('turns right on mouse right and looks up on mouse up', () => {
    const s = new InputState({ sensitivity: 1 });
    s.look(100, -50);
    expect(s.yaw).toBeCloseTo(-100 * DEG_PER_COUNT * D2R);
    expect(s.pitch).toBeCloseTo(50 * DEG_PER_COUNT * D2R);
    const inv = new InputState({ sensitivity: 1, invertY: true });
    inv.look(0, -50);
    expect(inv.pitch).toBeLessThan(0);
  });

  it('clamps pitch and wraps yaw', () => {
    const s = new InputState({ sensitivity: 10 });
    s.look(0, -100000);
    expect(s.pitch).toBeCloseTo(LOOK.maxPitchDeg * D2R);
    s.look(0, 100000);
    expect(s.pitch).toBeCloseTo(-LOOK.maxPitchDeg * D2R);
    s.setLook(3 * Math.PI, 0);
    expect(s.yaw).toBeCloseTo(Math.PI);
    expect(wrapAngle(-Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(0.5)).toBeCloseTo(0.5);
  });

  it('scales look by the ADS look scale', () => {
    const s = new InputState({ sensitivity: 1 });
    s.setLookScale(0.25);
    s.look(100, 0);
    expect(s.yaw).toBeCloseTo(-25 * DEG_PER_COUNT * D2R);
  });

  it('releaseAll drops held keys, and seq/renderTick pass through', () => {
    const s = new InputState();
    s.press('KeyW');
    s.sample(0, 0);
    s.releaseAll();
    const cmd = s.sample(7, 42);
    expect(cmd.moveZ).toBe(0);
    expect(cmd.seq).toBe(7);
    expect(cmd.renderTick).toBe(42);
  });

  it('honours rebinding', () => {
    const s = new InputState();
    s.updateSettings({ bindings: { ...s.currentSettings.bindings, jump: ['KeyF'] } });
    expect(s.press('Space')).toBe(false);
    s.press('KeyF');
    expect(hasButton(s.sample(0, 0).buttons, Button.Jump)).toBe(true);
  });
});
