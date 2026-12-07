// DOM-free input state: key/mouse events in, one `InputCmd` per sim tick out.
// The DOM wiring lives in `attachInput.ts`, so this class is unit-testable in Node.
import { Button, LOOK } from '@game/shared';
import type { InputCmd } from '@game/shared';
import { DEFAULT_BINDINGS, indexBindings } from './bindings';
import type { Action, Bindings } from './bindings';
import { GAMEPAD } from './gamepadConfig';
import { DEFAULT_PAD_BINDINGS } from './padBindings';
import type { PadBindings } from './padBindings';

/** Controller feel settings (doc 11 "Controller"). Invert Y is the shared `invertY`. */
export interface PadSettings {
  /** Look speed at full right-stick deflection, degrees per second (hipfire). */
  lookSensitivity: number;
  /** Look multiplier while aiming, replacing the mouse's ADS multiplier for stick look. */
  adsMult: number;
  /** Radial deadzones, fraction of full deflection. */
  moveDeadzone: number;
  lookDeadzone: number;
  /** Controller aim assist (doc 07 "Aim assist"); never applies to the mouse. */
  aimAssist: boolean;
  /** Aim assist strength, percent (100 = the `AIM_ASSIST` numbers, 0 = off). */
  aimAssistStrength: number;
}

export const DEFAULT_PAD_SETTINGS: PadSettings = {
  lookSensitivity: GAMEPAD.lookSensitivity,
  adsMult: GAMEPAD.adsMult,
  moveDeadzone: GAMEPAD.moveDeadzone,
  lookDeadzone: GAMEPAD.lookDeadzone,
  aimAssist: true,
  aimAssistStrength: 100,
};

export interface InputSettings {
  /** Degrees of turn per mouse count = 0.022 x sensitivity (the classic Quake/Source scale). */
  sensitivity: number;
  /** Multiplier on top of the zoom-matched ADS scaling. 1 = same feel as hipfire relative to the zoomed FOV. */
  adsSensitivityMult: number;
  invertY: boolean;
  adsMode: 'hold' | 'toggle';
  crouchMode: 'hold' | 'toggle';
  bindings: Bindings;
  pad: PadSettings;
  /** Controller buttons (padBindings.ts); sticks are fixed. */
  padBindings: PadBindings;
}

export const DEFAULT_INPUT_SETTINGS: InputSettings = {
  sensitivity: 2,
  adsSensitivityMult: 1,
  invertY: false,
  adsMode: 'hold',
  crouchMode: 'hold',
  bindings: DEFAULT_BINDINGS,
  pad: DEFAULT_PAD_SETTINGS,
  padBindings: DEFAULT_PAD_BINDINGS,
};

export const DEG_PER_COUNT = 0.022;
const DEG = Math.PI / 180;
const MAX_PITCH = LOOK.maxPitchDeg * DEG;

/** Actions sent only on the tick they were pressed (no "held" state). */
const PULSE_ACTIONS: ReadonlySet<Action> = new Set([
  'switchWeapon',
  'selectPrimary',
  'selectPistol',
  'selectSpecial',
]);

const ACTION_BUTTON: Partial<Record<Action, number>> = {
  fire: Button.Fire,
  ads: Button.Ads,
  jump: Button.Jump,
  crouch: Button.Crouch,
  sprint: Button.Sprint,
  reload: Button.Reload,
  melee: Button.Melee,
  interact: Button.Interact,
  switchWeapon: Button.SwitchWeapon,
  selectPrimary: Button.SelectPrimary,
  selectPistol: Button.SelectPistol,
  selectSpecial: Button.SelectSpecial,
  throwGrenade: Button.ThrowGrenade,
  throwKnife: Button.ThrowKnife,
};

/** Wraps an angle to (-PI, PI]. */
export function wrapAngle(a: number): number {
  const t = 2 * Math.PI;
  a = ((((a + Math.PI) % t) + t) % t) - Math.PI;
  return a === -Math.PI ? Math.PI : a;
}

export class InputState {
  /** Look angles, updated on every mouse event (not per tick) so the camera can use them right away. */
  yaw = 0;
  pitch = 0;

  private settings: InputSettings;
  private byCode: Map<string, Action[]>;
  private heldCodes = new Set<string>();
  /** Pressed since the last sample. A tap shorter than one tick still reaches one InputCmd. */
  private latched = new Set<Action>();
  private adsToggled = false;
  private crouchToggled = false;
  /** Toggle mode: a crouch press made while sprinting, sent as one tick of Crouch (D166). */
  private crouchPulse = false;
  /** Extra look scale while aiming; set each frame by the camera (zoom ratio x ADS multiplier). */
  private lookScale = 1;
  /** Gamepad channel (input/gamepad.ts): actions held on the pad and the left stick, -1..1. */
  private padHeld = new Set<Action>();
  private padX = 0;
  private padZ = 0;
  /** Which device moved or aimed last: aim assist only runs for the pad. */
  private device: 'mouse' | 'pad' = 'mouse';
  /** Right-stick deflection (after deadzone and curve) since the last `takePadLook`. */
  private padLookMag = 0;
  /** Aim assist slowdown on right-stick look speed, set each frame by the game. */
  private padAssistScale = 1;

  constructor(settings: Partial<InputSettings> = {}) {
    this.settings = { ...DEFAULT_INPUT_SETTINGS, ...settings };
    this.byCode = indexBindings(this.settings.bindings);
  }

  get currentSettings(): Readonly<InputSettings> {
    return this.settings;
  }

  updateSettings(patch: Partial<InputSettings>): void {
    this.settings = { ...this.settings, ...patch };
    this.byCode = indexBindings(this.settings.bindings);
    if (this.settings.adsMode === 'hold') this.adsToggled = false;
    if (this.settings.crouchMode === 'hold') this.crouchToggled = false;
  }

  /** Sets the look angles directly (spawn, server correction). Radians. */
  setLook(yaw: number, pitch: number): void {
    this.yaw = wrapAngle(yaw);
    this.pitch = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch));
  }

  setLookScale(scale: number): void {
    this.lookScale = scale;
  }

  /** Returns true if the code is bound (so the caller can preventDefault). */
  press(code: string): boolean {
    const actions = this.byCode.get(code);
    if (!actions) return false;
    if (this.heldCodes.has(code)) return true; // key repeat
    this.heldCodes.add(code);
    this.device = 'mouse';
    for (const a of actions) {
      this.latched.add(a);
      if (a === 'ads' && this.settings.adsMode === 'toggle') this.adsToggled = !this.adsToggled;
      if (a === 'crouch') this.toggleCrouch();
    }
    return true;
  }

  release(code: string): boolean {
    const bound = this.byCode.has(code);
    this.heldCodes.delete(code);
    return bound;
  }

  /** Wheel ticks have no "up" event: they are pulses. */
  pulse(code: string): void {
    for (const a of this.byCode.get(code) ?? []) this.latched.add(a);
  }

  /** A pad button went down: same latch and toggle rules as a key press. */
  padPress(action: Action): void {
    if (this.padHeld.has(action)) return;
    this.padHeld.add(action);
    this.latched.add(action);
    this.device = 'pad';
    if (action === 'ads' && this.settings.adsMode === 'toggle') this.adsToggled = !this.adsToggled;
    if (action === 'crouch') this.toggleCrouch();
  }

  /**
   * Toggle-mode crouch press. While sprinting it is a one-tick pulse (it starts or cancels a slide,
   * D166) instead of flipping the toggle, so the sim sees a fresh press each time and the player
   * isn't left latched in a crouch after the slide.
   */
  private toggleCrouch(): void {
    if (this.settings.crouchMode !== 'toggle') return;
    const sprinting =
      (this.isHeld('sprint') || this.latched.has('sprint')) &&
      (this.keyHeld('forward') || this.padZ > 0.3);
    if (sprinting) this.crouchPulse = true;
    else this.crouchToggled = !this.crouchToggled;
  }

  /** A pad action ended. `linger` keeps it on for the next sample (e.g. sprint into a crouch). */
  padRelease(action: Action, linger = false): void {
    this.padHeld.delete(action);
    if (linger) this.latched.add(action);
  }

  /** One-tick pad action (weapon cycle, special slot, reload tap). */
  padPulse(action: Action): void {
    this.latched.add(action);
  }

  /** Left stick after deadzone, -1..1 (+x right, +z forward). Added to WASD, clamped. */
  setPadMove(x: number, z: number): void {
    this.padX = Math.max(-1, Math.min(1, x));
    this.padZ = Math.max(-1, Math.min(1, z));
    if (x !== 0 || z !== 0) this.device = 'pad';
  }

  /** True while the controller is the device in use (its stick or a button was used last). */
  get usingPad(): boolean {
    return this.device === 'pad';
  }

  /** Left-stick deflection after the deadzone, 0..1. */
  get padMoveMag(): number {
    return Math.min(1, Math.hypot(this.padX, this.padZ));
  }

  /** Right-stick deflection used since the last call (0 = the stick was at rest), then clears it. */
  takePadLook(): number {
    const m = this.padLookMag;
    this.padLookMag = 0;
    return m;
  }

  /** Aim assist slowdown: multiplier on right-stick look speed (1 = none). Mouse look ignores it. */
  setPadAssistScale(scale: number): void {
    this.padAssistScale = Math.max(0, Math.min(1, scale));
  }

  /** Pad left play (menu, chat, disconnect): drop everything it held. Toggles stay. */
  padReleaseAll(): void {
    this.padHeld.clear();
    this.padX = this.padZ = 0;
    this.padLookMag = 0;
  }

  /**
   * Right stick after deadzone and curve, -1..1 (+y = pulled down), over `dt` seconds. Uses the same
   * zoom-matched scale as the mouse; while aiming, the pad's ADS multiplier replaces the mouse's.
   */
  padLook(x: number, y: number, dt: number): void {
    const p = this.settings.pad;
    const ads = this.isActive('ads') ? p.adsMult / (this.settings.adsSensitivityMult || 1) : 1;
    const k = p.lookSensitivity * DEG * dt * this.lookScale * ads * this.padAssistScale;
    this.device = 'pad';
    this.padLookMag = Math.max(this.padLookMag, Math.min(1, Math.hypot(x, y)));
    const ySign = this.settings.invertY ? -1 : 1;
    // Stick right turns right (yaw decreases); stick down (y > 0) looks down.
    this.setLook(this.yaw - x * k, this.pitch - y * k * ySign);
  }

  /** Releases every held key (window blur, pointer lock lost). Toggles stay as they are. */
  releaseAll(): void {
    this.heldCodes.clear();
  }

  /** Mouse movement in counts (pixels with raw input). */
  look(dx: number, dy: number): void {
    if (dx !== 0 || dy !== 0) this.device = 'mouse';
    const k = DEG_PER_COUNT * this.settings.sensitivity * this.lookScale * DEG;
    const ySign = this.settings.invertY ? -1 : 1;
    // Mouse right turns right (yaw decreases: positive yaw is a left turn). Mouse up (dy < 0) looks up.
    this.setLook(this.yaw - dx * k, this.pitch - dy * k * ySign);
  }

  /** True while any key bound to the action, or the pad, holds it (ignores toggles and latches). */
  isHeld(action: Action): boolean {
    return this.keyHeld(action) || this.padHeld.has(action);
  }

  /** Whether the action is active this tick, after toggles. */
  isActive(action: Action): boolean {
    if (action === 'ads' && this.settings.adsMode === 'toggle') return this.adsToggled;
    if (action === 'crouch' && this.settings.crouchMode === 'toggle')
      return this.crouchToggled || this.crouchPulse;
    return this.isHeld(action);
  }

  /** Produces the InputCmd for one sim tick and clears the per-tick latches. */
  sample(seq: number, renderTick: number): InputCmd {
    let buttons = 0;
    for (const [action, bit] of Object.entries(ACTION_BUTTON) as [Action, number][]) {
      const latched = this.latched.has(action);
      const on = PULSE_ACTIONS.has(action)
        ? latched
        : this.isActive(action) || (latched && !this.isToggleMode(action));
      if (on) buttons |= bit;
    }
    this.latched.clear();
    this.crouchPulse = false;
    const axis = (pos: Action, neg: Action, pad: number) =>
      Math.max(
        -127,
        Math.min(
          127,
          (this.keyHeld(pos) ? 127 : 0) - (this.keyHeld(neg) ? 127 : 0) + Math.round(pad * 127),
        ),
      );
    return {
      seq: seq >>> 0,
      renderTick: renderTick >>> 0,
      buttons,
      yaw: this.yaw,
      pitch: this.pitch,
      moveX: axis('right', 'left', this.padX),
      moveZ: axis('forward', 'back', this.padZ),
    };
  }

  private keyHeld(action: Action): boolean {
    for (const code of this.settings.bindings[action]) if (this.heldCodes.has(code)) return true;
    return false;
  }

  private isToggleMode(action: Action): boolean {
    return (
      (action === 'ads' && this.settings.adsMode === 'toggle') ||
      (action === 'crouch' && this.settings.crouchMode === 'toggle')
    );
  }
}
