// Client settings (doc 11) saved in localStorage. Loading never throws: anything missing or invalid
// falls back to its default, so an old or hand-edited entry can't break the game.
import { DEFAULT_MASTER_VOLUME, DEFAULT_SFX_VOLUME, VOLUME_RANGE } from '../audio/logic';
import { DEFAULT_BINDINGS } from '../input/bindings';
import type { Action, Bindings } from '../input/bindings';
import { DEFAULT_INPUT_SETTINGS } from '../input/inputState';
import {
  AIM_ASSIST_STRENGTH_RANGE,
  PAD_ADS_MULT_RANGE,
  PAD_DEADZONE_RANGE,
  PAD_LOOK_SENS_RANGE,
} from '../input/gamepadConfig';
import { DEFAULT_PAD_BINDINGS, clonePadBindings, sanitizePadBindings } from '../input/padBindings';
import { DEFAULT_FOV, MAX_FOV, MIN_FOV } from '../render/fpCamera';
import { DEFAULT_PRESET, isPresetId } from '../render/presets';
import { CHAT_RESERVED_CODES } from './chatModel';
import type { ClientSettings } from './types';

export const SETTINGS_KEY = 'fps.settings.v1';
export const NICKNAME_KEY = 'fps.nickname';

export const SENSITIVITY_RANGE = { min: 0.1, max: 10, step: 0.05 } as const;
export const ADS_MULT_RANGE = { min: 0.2, max: 2, step: 0.05 } as const;

export const DEFAULT_SETTINGS: ClientSettings = {
  input: {
    ...DEFAULT_INPUT_SETTINGS,
    bindings: cloneBindings(DEFAULT_BINDINGS),
    pad: { ...DEFAULT_INPUT_SETTINGS.pad },
    padBindings: clonePadBindings(DEFAULT_PAD_BINDINGS),
  },
  fovDeg: DEFAULT_FOV,
  preset: DEFAULT_PRESET,
  showFps: false,
  showPing: true,
  showDamageNumbers: true,
  masterVolume: DEFAULT_MASTER_VOLUME,
  sfxVolume: DEFAULT_SFX_VOLUME,
};

/** The subset of Storage we use (injectable for tests). */
export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem'>;

export function cloneBindings(b: Bindings): Bindings {
  const out = {} as Bindings;
  for (const k of Object.keys(b) as Action[]) out[k] = [...b[k]];
  return out;
}

export function cloneSettings(s: ClientSettings): ClientSettings {
  return {
    ...s,
    input: {
      ...s.input,
      bindings: cloneBindings(s.input.bindings),
      pad: { ...s.input.pad },
      padBindings: clonePadBindings(s.input.padBindings),
    },
  };
}

const num = (v: unknown, def: number, min: number, max: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
const bool = (v: unknown, def: boolean) => (typeof v === 'boolean' ? v : def);
const mode = (v: unknown, def: 'hold' | 'toggle') => (v === 'hold' || v === 'toggle' ? v : def);

/** Validates untrusted JSON into complete settings. */
export function sanitizeSettings(raw: unknown): ClientSettings {
  const d = DEFAULT_SETTINGS;
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const i = (typeof r.input === 'object' && r.input !== null ? r.input : {}) as Record<
    string,
    unknown
  >;
  const rb = (typeof i.bindings === 'object' && i.bindings !== null ? i.bindings : {}) as Record<
    string,
    unknown
  >;
  const rp = (typeof i.pad === 'object' && i.pad !== null ? i.pad : {}) as Record<string, unknown>;
  const dp = d.input.pad;
  const bindings = cloneBindings(d.input.bindings);
  for (const action of Object.keys(bindings) as Action[]) {
    const v = rb[action];
    if (
      Array.isArray(v) &&
      v.every((c) => typeof c === 'string' && c.length > 0 && c.length < 32)
    ) {
      bindings[action] = (v as string[])
        .filter((c) => !CHAT_RESERVED_CODES.includes(c))
        .slice(0, 3);
    }
  }
  return {
    input: {
      sensitivity: num(
        i.sensitivity,
        d.input.sensitivity,
        SENSITIVITY_RANGE.min,
        SENSITIVITY_RANGE.max,
      ),
      adsSensitivityMult: num(
        i.adsSensitivityMult,
        d.input.adsSensitivityMult,
        ADS_MULT_RANGE.min,
        ADS_MULT_RANGE.max,
      ),
      invertY: bool(i.invertY, d.input.invertY),
      adsMode: mode(i.adsMode, d.input.adsMode),
      crouchMode: mode(i.crouchMode, d.input.crouchMode),
      bindings,
      pad: {
        lookSensitivity: num(
          rp.lookSensitivity,
          dp.lookSensitivity,
          PAD_LOOK_SENS_RANGE.min,
          PAD_LOOK_SENS_RANGE.max,
        ),
        adsMult: num(rp.adsMult, dp.adsMult, PAD_ADS_MULT_RANGE.min, PAD_ADS_MULT_RANGE.max),
        moveDeadzone: num(
          rp.moveDeadzone,
          dp.moveDeadzone,
          PAD_DEADZONE_RANGE.min,
          PAD_DEADZONE_RANGE.max,
        ),
        lookDeadzone: num(
          rp.lookDeadzone,
          dp.lookDeadzone,
          PAD_DEADZONE_RANGE.min,
          PAD_DEADZONE_RANGE.max,
        ),
        aimAssist: bool(rp.aimAssist, dp.aimAssist),
        aimAssistStrength: Math.round(
          num(
            rp.aimAssistStrength,
            dp.aimAssistStrength,
            AIM_ASSIST_STRENGTH_RANGE.min,
            AIM_ASSIST_STRENGTH_RANGE.max,
          ),
        ),
      },
      padBindings: sanitizePadBindings(i.padBindings),
    },
    fovDeg: Math.round(num(r.fovDeg, d.fovDeg, MIN_FOV, MAX_FOV)),
    preset: isPresetId(r.preset) ? r.preset : d.preset,
    showFps: bool(r.showFps, d.showFps),
    showPing: bool(r.showPing, d.showPing),
    showDamageNumbers: bool(r.showDamageNumbers, d.showDamageNumbers),
    masterVolume: Math.round(
      num(r.masterVolume, d.masterVolume, VOLUME_RANGE.min, VOLUME_RANGE.max),
    ),
    sfxVolume: Math.round(num(r.sfxVolume, d.sfxVolume, VOLUME_RANGE.min, VOLUME_RANGE.max)),
  };
}

export function loadSettings(store: KeyValueStore | null): ClientSettings {
  try {
    const text = store?.getItem(SETTINGS_KEY);
    return sanitizeSettings(text ? JSON.parse(text) : null);
  } catch {
    return cloneSettings(DEFAULT_SETTINGS);
  }
}

export function saveSettings(store: KeyValueStore | null, s: ClientSettings): void {
  try {
    store?.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch {
    // Storage full or disabled (private mode): settings just won't persist.
  }
}

/**
 * Binds `code` to `action` as its primary key. The code is removed from every other action, so one
 * key never triggers two actions. Returns a new Bindings.
 */
export function rebind(b: Bindings, action: Action, code: string): Bindings {
  // Enter opens the text chat, so it can't be bound to a game action.
  if (CHAT_RESERVED_CODES.includes(code)) return cloneBindings(b);
  const out = cloneBindings(b);
  for (const a of Object.keys(out) as Action[]) out[a] = out[a].filter((c) => c !== code);
  out[action] = [code, ...out[action].filter((c) => c !== code)].slice(0, 3);
  return out;
}

/** "KeyW" -> "W", "Mouse0" -> "Mouse 1", "ShiftLeft" -> "Shift". */
export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const m = /^Mouse(\d)$/.exec(code);
  if (m)
    return (
      ['Left click', 'Middle click', 'Right click', 'Mouse 4', 'Mouse 5'][Number(m[1])] ?? code
    );
  if (code === 'WheelUp') return 'Wheel up';
  if (code === 'WheelDown') return 'Wheel down';
  return code.replace(/(Left|Right)$/, '').replace(/^Arrow/, '') || code;
}
