// Gamepad -> InputState (doc 07 "Controller"). DOM-free so it runs under Vitest: the browser
// polling lives in gamepadDriver.ts. Sticks are fixed (left move, right look); buttons follow the
// player's PadBindings (padBindings.ts; default CoD-like layout in doc 07). Start is always the menu.
// Per action, whichever button it is bound to:
//   sprint: a press toggles it on; it ends on stick < 0.3 forward, or a press of fire or crouch
//           (crouch keeps it one more tick, so it slides) — D165. Aiming keeps it (s17): sprint +
//           aim is an aimed sprint in the sim, and letting go of aim sprints again
//   reload: one tick per press (so a button shared with interact reloads on press, interacts held)
//   everything else: held while the button is down, like a key
import type { Action } from './bindings';
import { GAMEPAD, PadAxis, PadButton } from './gamepadConfig';
import type { PadSettings } from './inputState';
import { DEFAULT_PAD_BINDINGS, indexPadBindings } from './padBindings';
import type { PadAction, PadBindings } from './padBindings';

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
  readonly currentSettings: { readonly pad: PadSettings; readonly padBindings?: PadBindings };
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

/** Actions sent for one tick per press instead of held (D165 X: press reloads, hold interacts). */
const PAD_PULSE: ReadonlySet<Action> = new Set<Action>(['reload']);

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
  /** Reverse index of the last bindings seen (rebuilt when the settings object changes). */
  private bindings: PadBindings | null = null;
  private byButton = new Map<number, PadAction[]>();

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

    const byButton = this.index(target.currentSettings.padBindings ?? DEFAULT_PAD_BINDINGS);
    const pressedActions = new Set<PadAction>();
    for (const b of released)
      for (const action of byButton.get(b) ?? [])
        if (action !== 'sprint' && !PAD_PULSE.has(action)) target.padRelease(action);
    for (const b of pressed) {
      for (const action of byButton.get(b) ?? []) {
        pressedActions.add(action);
        if (action === 'sprint') continue; // toggled below
        if (PAD_PULSE.has(action)) target.padPulse(action);
        else target.padPress(action);
      }
    }

    // Sprint (CoD-style): its button turns it on; it ends when you stop pushing forward, fire or
    // crouch. Aiming doesn't end it (s17): the sim turns sprint + aim into an aimed sprint.
    if (pressedActions.has('sprint')) this.setSprint(target, true);
    if (this.sprint) {
      if (pressedActions.has('crouch')) this.setSprint(target, false, true);
      else if (fwd < GAMEPAD.sprintReleaseForward || pressedActions.has('fire'))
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

  private index(b: PadBindings): Map<number, PadAction[]> {
    if (b !== this.bindings) {
      this.bindings = b;
      // Start is the menu button whatever a save says.
      this.byButton = indexPadBindings(b);
      this.byButton.delete(PadButton.Start);
    }
    return this.byButton;
  }

  private setSprint(target: PadTarget, on: boolean, linger = false): void {
    if (on === this.sprint) return;
    this.sprint = on;
    // Crouching out of a sprint keeps sprint for one more tick, so the sim sees crouch-while-sprinting.
    if (on) target.padPress('sprint');
    else target.padRelease('sprint', linger);
  }
}

/** How long the settings screen waits for a button when rebinding (ms). */
export const PAD_CAPTURE_TIMEOUT_MS = 5000;

export type PadCaptureResult =
  | { readonly kind: 'pending' }
  | { readonly kind: 'button'; readonly button: number }
  | { readonly kind: 'cancel' };

/**
 * Waits for one fresh button press (settings "rebind"). Buttons already down when the capture
 * starts don't count until pressed again. Start cancels (it stays the menu button), as does the
 * timeout. Other non-bindable buttons (Home) are ignored. Feed it one frame at a time.
 */
export class PadCapture {
  private prev: boolean[] | null = null;
  private start: number | null = null;
  private result: PadCaptureResult = { kind: 'pending' };

  constructor(
    private readonly isBindable: (button: number) => boolean,
    private readonly timeoutMs = PAD_CAPTURE_TIMEOUT_MS,
  ) {}

  update(pad: GamepadLike | null, nowMs: number): PadCaptureResult {
    if (this.result.kind !== 'pending') return this.result;
    this.start ??= nowMs;
    const cur = pad ? readButtons(pad) : [];
    const prev = this.prev ?? cur;
    this.prev = cur;
    const { pressed } = buttonEdges(prev, cur);
    if (pressed.includes(PadButton.Start)) this.result = { kind: 'cancel' };
    else {
      const b = pressed.find((p) => this.isBindable(p));
      if (b !== undefined) this.result = { kind: 'button', button: b };
      else if (nowMs - this.start >= this.timeoutMs) this.result = { kind: 'cancel' };
    }
    return this.result;
  }
}
