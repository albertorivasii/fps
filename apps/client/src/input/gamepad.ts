// Gamepad -> InputState (doc 07 "Controller"). DOM-free so it runs under Vitest: the browser
// polling lives in gamepadDriver.ts. Standard mapping, CoD-like default layout:
//   left stick move · L3 sprint (toggle) · right stick look · LT aim · RT fire · A jump · B crouch
//   X reload (tap) / interact (hold) · Y swap weapon · RB melee · D-pad up Super Shotgun
//   LB sticky grenade · D-pad right throwing knife
//   Start menu · Back/View (hold) scoreboard
import type { Action } from './bindings';
import { GAMEPAD, PadAxis, PadButton } from './gamepadConfig';
import type { PadSettings } from './inputState';

/** The parts of the browser `Gamepad` we read (a real Gamepad satisfies it). */
export interface GamepadLike {
  readonly id: string;
  readonly mapping: string;
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
  readonly axes: readonly number[];
}

/** The InputState methods the mapper drives (InputState implements it). */
export interface PadTarget {
  padPress(action: Action): void;
  padRelease(action: Action, linger?: boolean): void;
  padPulse(action: Action): void;
  setPadMove(x: number, z: number): void;
  padLook(x: number, y: number, dt: number): void;
  padReleaseAll(): void;
  readonly currentSettings: { readonly pad: PadSettings };
}

/**
 * Radial deadzone with rescaling: inside `deadzone` the stick is 0; outside, the magnitude is
 * remapped from (deadzone..1) to (0..1) and raised to `exponent`, keeping the direction.
 */
export function radialDeadzone(
  x: number,
  y: number,
  deadzone: number,
  exponent = 1,
): { x: number; y: number } {
  const mag = Math.hypot(x, y);
  if (mag <= deadzone || mag === 0) return { x: 0, y: 0 };
  const t = Math.min(1, (mag - deadzone) / Math.max(1e-6, 1 - deadzone));
  const k = Math.pow(t, exponent) / mag;
  return { x: x * k, y: y * k };
}

/** Pressed state of every button, with the trigger threshold on LT/RT. */
export function readButtons(pad: GamepadLike): boolean[] {
  return pad.buttons.map((b, i) => {
    const analogTrigger = i === PadButton.LT || i === PadButton.RT;
    const threshold = analogTrigger ? GAMEPAD.triggerThreshold : GAMEPAD.buttonThreshold;
    // Triggers go by value only (some browsers report `pressed` at a tiny travel).
    return analogTrigger ? b.value >= threshold : b.pressed || b.value >= threshold;
  });
}

/** Buttons that went down / up between two frames. */
export function buttonEdges(
  prev: readonly boolean[],
  cur: readonly boolean[],
): { pressed: number[]; released: number[] } {
  const pressed: number[] = [];
  const released: number[] = [];
  const n = Math.max(prev.length, cur.length);
  for (let i = 0; i < n; i++) {
    const was = prev[i] ?? false;
    const is = cur[i] ?? false;
    if (is && !was) pressed.push(i);
    else if (was && !is) released.push(i);
  }
  return { pressed, released };
}

/** Buttons held as an action for as long as they are down. */
const HELD: ReadonlyArray<[number, Action]> = [
  [PadButton.A, 'jump'],
  [PadButton.B, 'crouch'],
  [PadButton.X, 'interact'],
  [PadButton.RB, 'melee'],
  [PadButton.LT, 'ads'],
  [PadButton.RT, 'fire'],
  [PadButton.Back, 'scoreboard'],
];

/** Buttons that send one tick of an action on press. */
const PULSE: ReadonlyArray<[number, Action]> = [
  [PadButton.X, 'reload'],
  [PadButton.Y, 'switchWeapon'],
  [PadButton.Up, 'selectSpecial'],
  [PadButton.LB, 'throwGrenade'],
  [PadButton.Right, 'throwKnife'],
];

export interface PadFrameResult {
  /** Start was pressed this frame (open/close the Esc menu). Reported in and out of play. */
  start: boolean;
  /** Any button went down this frame. */
  anyPress: boolean;
}

/** Stateful pad -> InputState mapper. Call `update` once per render frame. */
export class PadMapper {
  private prev: boolean[] = [];
  private inPlay = false;
  private sprint = false;

  /**
   * `pad` null = no controller. `inPlay` false (menu, chat, not joined) releases everything the pad
   * held; buttons already down when play starts don't count as presses.
   */
  update(
    target: PadTarget | null,
    pad: GamepadLike | null,
    dt: number,
    inPlay: boolean,
  ): PadFrameResult {
    const cur = pad ? readButtons(pad) : [];
    const { pressed, released } = buttonEdges(this.prev, cur);
    this.prev = cur;
    const result: PadFrameResult = {
      start: pressed.includes(PadButton.Start),
      anyPress: pressed.length > 0,
    };

    const play = inPlay && target !== null && pad !== null;
    if (!play) {
      if (this.inPlay) target?.padReleaseAll();
      this.inPlay = false;
      this.sprint = false;
      return result;
    }
    // Buttons already down when play starts (e.g. Start closing the menu) only act once pressed again.
    this.inPlay = true;

    const s = target.currentSettings.pad;
    const axis = (i: number) => pad.axes[i] ?? 0;
    const move = radialDeadzone(
      axis(PadAxis.LX),
      axis(PadAxis.LY),
      s.moveDeadzone,
      GAMEPAD.moveExponent,
    );
    const fwd = -move.y;
    target.setPadMove(move.x, fwd);

    for (const b of released)
      for (const [hb, action] of HELD) if (hb === b) target.padRelease(action);
    for (const b of pressed) {
      for (const [hb, action] of HELD) if (hb === b) target.padPress(action);
      for (const [pb, action] of PULSE) if (pb === b) target.padPulse(action);
    }

    // Sprint (CoD-style): L3 turns it on; it ends when you stop pushing forward, aim, fire or crouch.
    if (pressed.includes(PadButton.L3)) this.setSprint(target, true);
    if (this.sprint) {
      if (pressed.includes(PadButton.B)) this.setSprint(target, false, true);
      else if (
        fwd < GAMEPAD.sprintReleaseForward ||
        pressed.includes(PadButton.LT) ||
        pressed.includes(PadButton.RT)
      )
        this.setSprint(target, false);
    }

    const look = radialDeadzone(
      axis(PadAxis.RX),
      axis(PadAxis.RY),
      s.lookDeadzone,
      GAMEPAD.lookExponent,
    );
    if (look.x !== 0 || look.y !== 0)
      target.padLook(look.x, look.y, Math.min(Math.max(dt, 0), GAMEPAD.maxFrameDt));
    return result;
  }

  /** Whether the toggled sprint is on (tests, debug). */
  get sprinting(): boolean {
    return this.sprint;
  }

  private setSprint(target: PadTarget, on: boolean, linger = false): void {
    if (on === this.sprint) return;
    this.sprint = on;
    // Crouching out of a sprint keeps sprint for one more tick, so the sim sees crouch-while-sprinting.
    if (on) target.padPress('sprint');
    else target.padRelease('sprint', linger);
  }
}
