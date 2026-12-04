// DOM-free input state: key/mouse events in, one `InputCmd` per sim tick out.
// The DOM wiring lives in `attachInput.ts`, so this class is unit-testable in Node.
import { Button, LOOK } from '@game/shared';
import type { InputCmd } from '@game/shared';
import { DEFAULT_BINDINGS, indexBindings } from './bindings';
import type { Action, Bindings } from './bindings';

export interface InputSettings {
  /** Degrees of turn per mouse count = 0.022 x sensitivity (the classic Quake/Source scale). */
  sensitivity: number;
  /** Multiplier on top of the zoom-matched ADS scaling. 1 = same feel as hipfire relative to the zoomed FOV. */
  adsSensitivityMult: number;
  invertY: boolean;
  adsMode: 'hold' | 'toggle';
  crouchMode: 'hold' | 'toggle';
  bindings: Bindings;
}

export const DEFAULT_INPUT_SETTINGS: InputSettings = {
  sensitivity: 2,
  adsSensitivityMult: 1,
  invertY: false,
  adsMode: 'hold',
  crouchMode: 'hold',
  bindings: DEFAULT_BINDINGS,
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
  /** Extra look scale while aiming; set each frame by the camera (zoom ratio x ADS multiplier). */
  private lookScale = 1;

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
    for (const a of actions) {
      this.latched.add(a);
      if (a === 'ads' && this.settings.adsMode === 'toggle') this.adsToggled = !this.adsToggled;
      if (a === 'crouch' && this.settings.crouchMode === 'toggle')
        this.crouchToggled = !this.crouchToggled;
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

  /** Releases every held key (window blur, pointer lock lost). Toggles stay as they are. */
  releaseAll(): void {
    this.heldCodes.clear();
  }

  /** Mouse movement in counts (pixels with raw input). */
  look(dx: number, dy: number): void {
    const k = DEG_PER_COUNT * this.settings.sensitivity * this.lookScale * DEG;
    const ySign = this.settings.invertY ? -1 : 1;
    // Mouse right turns right (yaw decreases: positive yaw is a left turn). Mouse up (dy < 0) looks up.
    this.setLook(this.yaw - dx * k, this.pitch - dy * k * ySign);
  }

  /** True while any key bound to the action is down (ignores toggles and latches). */
  isHeld(action: Action): boolean {
    for (const code of this.settings.bindings[action]) if (this.heldCodes.has(code)) return true;
    return false;
  }

  /** Whether the action is active this tick, after toggles. */
  isActive(action: Action): boolean {
    if (action === 'ads' && this.settings.adsMode === 'toggle') return this.adsToggled;
    if (action === 'crouch' && this.settings.crouchMode === 'toggle') return this.crouchToggled;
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
    const axis = (pos: Action, neg: Action) =>
      (this.isHeld(pos) ? 127 : 0) - (this.isHeld(neg) ? 127 : 0);
    return {
      seq: seq >>> 0,
      renderTick: renderTick >>> 0,
      buttons,
      yaw: this.yaw,
      pitch: this.pitch,
      moveX: axis('right', 'left'),
      moveZ: axis('forward', 'back'),
    };
  }

  private isToggleMode(action: Action): boolean {
    return (
      (action === 'ads' && this.settings.adsMode === 'toggle') ||
      (action === 'crouch' && this.settings.crouchMode === 'toggle')
    );
  }
}
