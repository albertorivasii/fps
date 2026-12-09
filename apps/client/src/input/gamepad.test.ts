import { describe, expect, it } from 'vitest';
import { Button, hasButton } from '@game/shared';
import { PadCapture, PadMapper, buttonEdges, radialDeadzone, readButtons } from './gamepad';
import type { GamepadLike } from './gamepad';
import { GAMEPAD, PadAxis, PadButton } from './gamepadConfig';
import { pickGamepad } from './gamepadDriver';
import { DEFAULT_PAD_SETTINGS, InputState } from './inputState';
import {
  DEFAULT_PAD_BINDINGS,
  clonePadBindings,
  isBindablePadButton,
  rebindPad,
} from './padBindings';
import type { PadAction } from './padBindings';

/** A fake standard-mapping pad: `down` lists pressed buttons, `values` analog values (triggers). */
function pad(
  down: number[] = [],
  axes: number[] = [0, 0, 0, 0],
  values: Record<number, number> = {},
): GamepadLike {
  return {
    id: 'Fake Pad (STANDARD GAMEPAD)',
    mapping: 'standard',
    axes,
    buttons: Array.from({ length: 17 }, (_, i) => {
      const value = values[i] ?? (down.includes(i) ? 1 : 0);
      return { pressed: down.includes(i) || value > 0, value };
    }),
  };
}

const stick = (lx: number, ly: number, rx = 0, ry = 0) => {
  const a = [0, 0, 0, 0];
  a[PadAxis.LX] = lx;
  a[PadAxis.LY] = ly;
  a[PadAxis.RX] = rx;
  a[PadAxis.RY] = ry;
  return a;
};

/** Runs one pad frame in play, then samples one InputCmd. */
function frame(m: PadMapper, s: InputState, p: GamepadLike | null, inPlay = true, dt = 1 / 60) {
  const r = m.update(s, p, dt, inPlay);
  return { r, cmd: s.sample(0, 0) };
}

describe('radialDeadzone', () => {
  it('zeroes the stick inside the deadzone', () => {
    expect(radialDeadzone(0.1, 0.1, 0.15)).toEqual({ x: 0, y: 0 });
    expect(radialDeadzone(0, 0, 0.15)).toEqual({ x: 0, y: 0 });
  });

  it('rescales so the edge of the deadzone is 0 and full deflection is 1', () => {
    const just = radialDeadzone(0.16, 0, 0.15);
    expect(just.x).toBeGreaterThan(0);
    expect(just.x).toBeLessThan(0.02);
    expect(radialDeadzone(1, 0, 0.15).x).toBeCloseTo(1);
    expect(radialDeadzone(0, -1, 0.15).y).toBeCloseTo(-1);
    // Halfway between deadzone and edge -> 0.5 (linear).
    expect(radialDeadzone(0.575, 0, 0.15).x).toBeCloseTo(0.5);
  });

  it('keeps the direction (radial, not per-axis)', () => {
    const r = radialDeadzone(0.5, 0.5, 0.15);
    expect(r.x).toBeCloseTo(r.y);
    // A diagonal just outside the radial deadzone isn't killed per-axis.
    const d = radialDeadzone(0.12, 0.12, 0.15);
    expect(d.x).toBeGreaterThan(0);
  });

  it('caps magnitude at 1 (square-ish gate corners)', () => {
    const r = radialDeadzone(1, 1, 0.15);
    expect(Math.hypot(r.x, r.y)).toBeCloseTo(1);
  });

  it('applies the response curve exponent', () => {
    // Halfway past the deadzone: 0.5^2 = 0.25 with exponent 2.
    expect(radialDeadzone(0.56, 0, 0.12, 2).x).toBeCloseTo(0.25);
    expect(radialDeadzone(1, 0, 0.12, 2).x).toBeCloseTo(1);
  });
});

describe('readButtons / buttonEdges', () => {
  it('uses the trigger threshold on LT/RT', () => {
    const below = readButtons(
      pad([], undefined, { [PadButton.RT]: GAMEPAD.triggerThreshold - 0.05 }),
    );
    expect(below[PadButton.RT]).toBe(false);
    const at = readButtons(pad([], undefined, { [PadButton.RT]: GAMEPAD.triggerThreshold }));
    expect(at[PadButton.RT]).toBe(true);
    expect(readButtons(pad([PadButton.A]))[PadButton.A]).toBe(true);
  });

  it('reports press and release edges', () => {
    expect(buttonEdges([false, true, true], [true, true, false])).toEqual({
      pressed: [0],
      released: [2],
    });
    expect(buttonEdges([], [false, true])).toEqual({ pressed: [1], released: [] });
    expect(buttonEdges([true], [])).toEqual({ pressed: [], released: [0] });
  });
});

describe('pickGamepad', () => {
  it('prefers a standard-mapping pad', () => {
    const odd = { ...pad(), id: 'odd', mapping: '' };
    const std = { ...pad(), id: 'std' };
    expect(pickGamepad([null, odd, std])?.id).toBe('std');
    expect(pickGamepad([null, odd])?.id).toBe('odd');
    expect(pickGamepad([null])).toBeNull();
  });
});

describe('PadMapper', () => {
  it('maps the left stick to analog moveX/moveZ with the deadzone', () => {
    const m = new PadMapper();
    const s = new InputState();
    // Full forward (stick up = -Y).
    expect(frame(m, s, pad([], stick(0, -1))).cmd.moveZ).toBe(127);
    // Half right past the deadzone.
    const { cmd } = frame(m, s, pad([], stick(0.575, 0)));
    expect(Math.abs(cmd.moveX - 64)).toBeLessThanOrEqual(1);
    expect(cmd.moveZ).toBe(0);
    // Drift inside the deadzone is nothing.
    const drift = frame(m, s, pad([], stick(0.1, 0.1))).cmd;
    expect(drift.moveX).toBe(0);
    expect(drift.moveZ).toBe(0);
  });

  it('adds to the keyboard and clamps', () => {
    const m = new PadMapper();
    const s = new InputState();
    s.press('KeyW');
    expect(frame(m, s, pad([], stick(0, -1))).cmd.moveZ).toBe(127);
    expect(frame(m, s, pad([], stick(0, 1))).cmd.moveZ).toBe(0);
  });

  it('maps the CoD layout to buttons', () => {
    const cases: [number, number][] = [
      [PadButton.A, Button.Jump],
      [PadButton.B, Button.Crouch],
      [PadButton.RB, Button.Melee],
      [PadButton.LT, Button.Ads],
      [PadButton.RT, Button.Fire],
      [PadButton.X, Button.Interact],
    ];
    for (const [b, bit] of cases) {
      const m = new PadMapper();
      const s = new InputState();
      frame(m, s, pad());
      expect(hasButton(frame(m, s, pad([b])).cmd.buttons, bit)).toBe(true);
      // Still held next frame.
      expect(hasButton(frame(m, s, pad([b])).cmd.buttons, bit)).toBe(true);
      expect(hasButton(frame(m, s, pad()).cmd.buttons, bit)).toBe(false);
    }
  });

  it('X: reload for one tick on press, interact while held', () => {
    const m = new PadMapper();
    const s = new InputState();
    frame(m, s, pad());
    const first = frame(m, s, pad([PadButton.X])).cmd.buttons;
    expect(hasButton(first, Button.Reload)).toBe(true);
    expect(hasButton(first, Button.Interact)).toBe(true);
    const held = frame(m, s, pad([PadButton.X])).cmd.buttons;
    expect(hasButton(held, Button.Reload)).toBe(false);
    expect(hasButton(held, Button.Interact)).toBe(true);
  });

  it('Y cycles weapons and D-pad up selects the special slot, once per press', () => {
    const m = new PadMapper();
    const s = new InputState();
    frame(m, s, pad());
    expect(hasButton(frame(m, s, pad([PadButton.Y])).cmd.buttons, Button.SwitchWeapon)).toBe(true);
    expect(hasButton(frame(m, s, pad([PadButton.Y])).cmd.buttons, Button.SwitchWeapon)).toBe(false);
    expect(hasButton(frame(m, s, pad([PadButton.Up])).cmd.buttons, Button.SelectSpecial)).toBe(
      true,
    );
  });

  it('a tap shorter than a tick still reaches one sample', () => {
    const m = new PadMapper();
    const s = new InputState();
    m.update(s, pad(), 0.004, true);
    m.update(s, pad([PadButton.A]), 0.004, true);
    m.update(s, pad(), 0.004, true);
    expect(hasButton(s.sample(0, 0).buttons, Button.Jump)).toBe(true);
    expect(hasButton(s.sample(1, 0).buttons, Button.Jump)).toBe(false);
  });

  it('Back held shows the scoreboard; Start is reported, not sent', () => {
    const m = new PadMapper();
    const s = new InputState();
    frame(m, s, pad());
    frame(m, s, pad([PadButton.Back]));
    expect(s.isHeld('scoreboard')).toBe(true);
    const { r, cmd } = frame(m, s, pad([PadButton.Back, PadButton.Start]));
    expect(r.start).toBe(true);
    expect(cmd.buttons).toBe(0);
    expect(frame(m, s, pad([PadButton.Start])).r.start).toBe(false);
  });

  it('reports Start even out of play (menu toggle)', () => {
    const m = new PadMapper();
    const s = new InputState();
    m.update(s, pad(), 0, false);
    expect(m.update(s, pad([PadButton.Start]), 0, false).start).toBe(true);
  });

  it('L3 toggles sprint on; it ends when the stick stops pushing forward', () => {
    const m = new PadMapper();
    const s = new InputState();
    const fwd = stick(0, -1);
    frame(m, s, pad([], fwd));
    expect(hasButton(frame(m, s, pad([PadButton.L3], fwd)).cmd.buttons, Button.Sprint)).toBe(true);
    // Released L3: still sprinting.
    expect(hasButton(frame(m, s, pad([], fwd)).cmd.buttons, Button.Sprint)).toBe(true);
    expect(m.sprinting).toBe(true);
    // Stick back to centre: sprint off, and stays off when pushing forward again.
    expect(hasButton(frame(m, s, pad([], stick(0, 0))).cmd.buttons, Button.Sprint)).toBe(false);
    expect(hasButton(frame(m, s, pad([], fwd)).cmd.buttons, Button.Sprint)).toBe(false);
  });

  it('firing ends the toggled sprint', () => {
    const m = new PadMapper();
    const s = new InputState();
    const fwd = stick(0, -1);
    frame(m, s, pad([], fwd));
    frame(m, s, pad([PadButton.L3], fwd));
    expect(hasButton(frame(m, s, pad([PadButton.RT], fwd)).cmd.buttons, Button.Sprint)).toBe(false);
    expect(m.sprinting).toBe(false);
  });

  it('aiming keeps the toggled sprint (s17 aimed sprint); letting go sprints again', () => {
    const m = new PadMapper();
    const s = new InputState();
    const fwd = stick(0, -1);
    frame(m, s, pad([], fwd));
    frame(m, s, pad([PadButton.L3], fwd));
    const aim = frame(m, s, pad([PadButton.LT], fwd)).cmd.buttons;
    expect(hasButton(aim, Button.Sprint)).toBe(true);
    expect(hasButton(aim, Button.Ads)).toBe(true);
    expect(m.sprinting).toBe(true);
    const after = frame(m, s, pad([], fwd)).cmd.buttons;
    expect(hasButton(after, Button.Sprint)).toBe(true);
    expect(hasButton(after, Button.Ads)).toBe(false);
  });

  it('crouch while sprinting keeps sprint for that one tick (slide), then drops it', () => {
    const m = new PadMapper();
    const s = new InputState();
    const fwd = stick(0, -1);
    frame(m, s, pad([], fwd));
    frame(m, s, pad([PadButton.L3], fwd));
    const slide = frame(m, s, pad([PadButton.B], fwd)).cmd.buttons;
    expect(hasButton(slide, Button.Crouch)).toBe(true);
    expect(hasButton(slide, Button.Sprint)).toBe(true);
    const after = frame(m, s, pad([PadButton.B], fwd)).cmd.buttons;
    expect(hasButton(after, Button.Crouch)).toBe(true);
    expect(hasButton(after, Button.Sprint)).toBe(false);
  });

  it('honours toggle crouch and toggle ADS', () => {
    const m = new PadMapper();
    const s = new InputState({ crouchMode: 'toggle', adsMode: 'toggle' });
    frame(m, s, pad());
    frame(m, s, pad([PadButton.B, PadButton.LT]));
    const on = frame(m, s, pad()).cmd.buttons;
    expect(hasButton(on, Button.Crouch)).toBe(true);
    expect(hasButton(on, Button.Ads)).toBe(true);
    frame(m, s, pad([PadButton.B]));
    expect(hasButton(frame(m, s, pad()).cmd.buttons, Button.Crouch)).toBe(false);
  });

  it('turns at the look speed with the response curve', () => {
    const m = new PadMapper();
    const s = new InputState();
    const D = Math.PI / 180;
    // Full right for 0.1 s: 200 deg/s -> 20 degrees right (yaw decreases).
    m.update(s, pad([], stick(0, 0, 1, 0)), 0.1, true);
    expect(s.yaw).toBeCloseTo(-GAMEPAD.lookSensitivity * 0.1 * D);
    // Half-way past the deadzone: a quarter of the speed (exponent 2).
    s.setLook(0, 0);
    const half = GAMEPAD.lookDeadzone + (1 - GAMEPAD.lookDeadzone) / 2;
    m.update(s, pad([], stick(0, 0, half, 0)), 0.1, true);
    expect(s.yaw).toBeCloseTo(-GAMEPAD.lookSensitivity * 0.1 * 0.25 * D);
    // Inside the deadzone: no turn.
    s.setLook(0, 0);
    m.update(s, pad([], stick(0, 0, 0.08, 0.08)), 0.1, true);
    expect(s.yaw).toBe(0);
    expect(s.pitch).toBe(0);
  });

  it('stick up looks up; invert Y flips it', () => {
    const m = new PadMapper();
    const s = new InputState();
    m.update(s, pad([], stick(0, 0, 0, -1)), 0.05, true);
    expect(s.pitch).toBeGreaterThan(0);
    const inv = new InputState({ invertY: true });
    new PadMapper().update(inv, pad([], stick(0, 0, 0, -1)), 0.05, true);
    expect(inv.pitch).toBeLessThan(0);
  });

  it('uses the zoom look scale and the pad ADS multiplier while aiming', () => {
    const D = Math.PI / 180;
    const s = new InputState({
      adsSensitivityMult: 1.5,
      pad: { ...DEFAULT_PAD_SETTINGS, lookSensitivity: 100, adsMult: 0.5 },
    });
    const m = new PadMapper();
    m.update(s, pad(), 0, true);
    m.update(s, pad([PadButton.LT]), 0, true);
    // The camera's scale includes the mouse ADS multiplier (zoom 0.8 x 1.5); the pad replaces it.
    s.setLookScale(0.8 * 1.5);
    m.update(s, pad([PadButton.LT], stick(0, 0, 1, 0)), 0.1, true);
    expect(s.yaw).toBeCloseTo(-100 * 0.1 * 0.8 * 0.5 * D);
  });

  it('caps the look step on a long frame', () => {
    const s = new InputState();
    new PadMapper().update(s, pad([], stick(0, 0, 1, 0)), 2, true);
    expect(s.yaw).toBeCloseTo(-GAMEPAD.lookSensitivity * GAMEPAD.maxFrameDt * (Math.PI / 180));
  });

  it('out of play: no look, no move, and everything held is released', () => {
    const m = new PadMapper();
    const s = new InputState();
    frame(m, s, pad());
    frame(m, s, pad([PadButton.RT], stick(0, -1)));
    const { cmd } = frame(m, s, pad([PadButton.RT], stick(0, -1, 1, 0)), false);
    expect(cmd.buttons).toBe(0);
    expect(cmd.moveZ).toBe(0);
    expect(s.yaw).toBe(0);
  });

  it('a button held when play starts acts only once pressed again', () => {
    const m = new PadMapper();
    const s = new InputState();
    frame(m, s, pad([PadButton.RT]), false);
    expect(hasButton(frame(m, s, pad([PadButton.RT])).cmd.buttons, Button.Fire)).toBe(false);
    frame(m, s, pad());
    expect(hasButton(frame(m, s, pad([PadButton.RT])).cmd.buttons, Button.Fire)).toBe(true);
  });

  it('a disconnected pad releases what it held', () => {
    const m = new PadMapper();
    const s = new InputState();
    frame(m, s, pad());
    frame(m, s, pad([PadButton.RT], stick(0, -1)));
    const { cmd } = frame(m, s, null);
    expect(cmd.buttons).toBe(0);
    expect(cmd.moveZ).toBe(0);
  });
});

describe('PadMapper with custom bindings', () => {
  /** InputState with the default layout changed by `edits` (applied in order through rebindPad). */
  const custom = (...edits: [PadAction, number][]) => {
    let b = DEFAULT_PAD_BINDINGS;
    for (const [a, btn] of edits) b = rebindPad(b, a, btn);
    return new InputState({ padBindings: b });
  };

  it('a rebound action follows its new button; the swapped one takes the old', () => {
    const m = new PadMapper();
    const s = custom(['jump', PadButton.B]);
    frame(m, s, pad());
    const b = frame(m, s, pad([PadButton.B])).cmd.buttons;
    expect(hasButton(b, Button.Jump)).toBe(true);
    expect(hasButton(b, Button.Crouch)).toBe(false);
    frame(m, s, pad());
    expect(hasButton(frame(m, s, pad([PadButton.A])).cmd.buttons, Button.Crouch)).toBe(true);
  });

  it('settings changes apply on the next frame', () => {
    const m = new PadMapper();
    const s = new InputState();
    frame(m, s, pad());
    s.updateSettings({ padBindings: rebindPad(DEFAULT_PAD_BINDINGS, 'fire', PadButton.R3) });
    expect(hasButton(frame(m, s, pad([PadButton.R3])).cmd.buttons, Button.Fire)).toBe(true);
    frame(m, s, pad());
    expect(hasButton(frame(m, s, pad([PadButton.RT])).cmd.buttons, Button.Fire)).toBe(false);
  });

  it('sprint toggles on whatever button it is bound to, and ends on the rebound fire', () => {
    const m = new PadMapper();
    const s = custom(['sprint', PadButton.LB], ['fire', PadButton.R3]);
    const fwd = stick(0, -1);
    frame(m, s, pad([], fwd));
    // L3 does nothing now.
    expect(hasButton(frame(m, s, pad([PadButton.L3], fwd)).cmd.buttons, Button.Sprint)).toBe(false);
    frame(m, s, pad([], fwd));
    frame(m, s, pad([PadButton.LB], fwd));
    expect(hasButton(frame(m, s, pad([], fwd)).cmd.buttons, Button.Sprint)).toBe(true);
    // RT no longer fires, so it doesn't end the sprint; the new fire button does.
    expect(hasButton(frame(m, s, pad([PadButton.RT], fwd)).cmd.buttons, Button.Sprint)).toBe(true);
    const fire = frame(m, s, pad([PadButton.R3], fwd)).cmd.buttons;
    expect(hasButton(fire, Button.Sprint)).toBe(false);
    expect(hasButton(fire, Button.Fire)).toBe(true);
  });

  it('crouch-to-slide works from the rebound crouch button', () => {
    const m = new PadMapper();
    const s = custom(['crouch', PadButton.R3]);
    const fwd = stick(0, -1);
    frame(m, s, pad([], fwd));
    frame(m, s, pad([PadButton.L3], fwd));
    const slide = frame(m, s, pad([PadButton.R3], fwd)).cmd.buttons;
    expect(hasButton(slide, Button.Crouch)).toBe(true);
    expect(hasButton(slide, Button.Sprint)).toBe(true);
    expect(hasButton(frame(m, s, pad([PadButton.R3], fwd)).cmd.buttons, Button.Sprint)).toBe(false);
  });

  it('reload + interact moved together keep press-reload / hold-interact', () => {
    const m = new PadMapper();
    const s = custom(['interact', PadButton.LB], ['reload', PadButton.LB]);
    frame(m, s, pad());
    const first = frame(m, s, pad([PadButton.LB])).cmd.buttons;
    expect(hasButton(first, Button.Reload)).toBe(true);
    expect(hasButton(first, Button.Interact)).toBe(true);
    const held = frame(m, s, pad([PadButton.LB])).cmd.buttons;
    expect(hasButton(held, Button.Reload)).toBe(false);
    expect(hasButton(held, Button.Interact)).toBe(true);
    // X is free now.
    frame(m, s, pad());
    expect(frame(m, s, pad([PadButton.X])).cmd.buttons).toBe(0);
  });

  it('a split reload still sends one tick per press', () => {
    const m = new PadMapper();
    const s = custom(['reload', PadButton.Down]);
    frame(m, s, pad());
    expect(hasButton(frame(m, s, pad([PadButton.Down])).cmd.buttons, Button.Reload)).toBe(true);
    expect(hasButton(frame(m, s, pad([PadButton.Down])).cmd.buttons, Button.Reload)).toBe(false);
    // X now only interacts.
    frame(m, s, pad());
    const x = frame(m, s, pad([PadButton.X])).cmd.buttons;
    expect(hasButton(x, Button.Interact)).toBe(true);
    expect(hasButton(x, Button.Reload)).toBe(false);
  });

  it('newly bound select slots work from the D-pad', () => {
    const m = new PadMapper();
    const s = custom(['selectPistol', PadButton.Left]);
    frame(m, s, pad());
    expect(hasButton(frame(m, s, pad([PadButton.Left])).cmd.buttons, Button.SelectPistol)).toBe(
      true,
    );
    expect(hasButton(frame(m, s, pad([PadButton.Left])).cmd.buttons, Button.SelectPistol)).toBe(
      false,
    );
  });

  it('Start stays the menu even if bindings name it', () => {
    const m = new PadMapper();
    const b = clonePadBindings(DEFAULT_PAD_BINDINGS);
    b.fire = [PadButton.Start]; // only possible by bypassing rebindPad / sanitize
    const s = new InputState({ padBindings: b });
    frame(m, s, pad());
    const { r, cmd } = frame(m, s, pad([PadButton.Start]));
    expect(r.start).toBe(true);
    expect(cmd.buttons).toBe(0);
  });
});

describe('PadCapture', () => {
  const cap = (timeout = 5000) => new PadCapture(isBindablePadButton, timeout);

  it('returns the first fresh press', () => {
    const c = cap();
    expect(c.update(pad(), 0).kind).toBe('pending');
    expect(c.update(pad([PadButton.LB]), 16)).toEqual({ kind: 'button', button: PadButton.LB });
    // Done: stays done.
    expect(c.update(pad([PadButton.A]), 32)).toEqual({ kind: 'button', button: PadButton.LB });
  });

  it('counts a trigger past the threshold as a button', () => {
    const c = cap();
    c.update(pad(), 0);
    expect(c.update(pad([], undefined, { [PadButton.LT]: 0.1 }), 16).kind).toBe('pending');
    expect(c.update(pad([], undefined, { [PadButton.LT]: 0.6 }), 32)).toEqual({
      kind: 'button',
      button: PadButton.LT,
    });
  });

  it('ignores a button already down when it starts until it is pressed again', () => {
    const c = cap();
    expect(c.update(pad([PadButton.A]), 0).kind).toBe('pending');
    expect(c.update(pad([PadButton.A]), 16).kind).toBe('pending');
    c.update(pad(), 32);
    expect(c.update(pad([PadButton.A]), 48)).toEqual({ kind: 'button', button: PadButton.A });
  });

  it('Start cancels; Home is ignored', () => {
    const c = cap();
    c.update(pad(), 0);
    expect(c.update(pad([16]), 16).kind).toBe('pending');
    expect(c.update(pad([PadButton.Start]), 32).kind).toBe('cancel');
  });

  it('times out', () => {
    const c = cap(5000);
    c.update(null, 1000);
    expect(c.update(null, 5999).kind).toBe('pending');
    expect(c.update(pad(), 6000).kind).toBe('cancel');
  });
});
