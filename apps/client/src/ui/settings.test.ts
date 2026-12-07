import { describe, expect, it } from 'vitest';
import { DEFAULT_BINDINGS } from '../input/bindings';
import {
  DEFAULT_SETTINGS,
  SETTINGS_KEY,
  keyLabel,
  loadSettings,
  rebind,
  sanitizeSettings,
  saveSettings,
} from './settings';
import { PadButton } from '../input/gamepadConfig';
import { DEFAULT_PAD_BINDINGS, rebindPad } from '../input/padBindings';

const sanitizePadBindingsOf = (raw: unknown) => sanitizeSettings(raw).input.padBindings;

const memStore = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    m,
  };
};

describe('settings', () => {
  it('defaults when nothing is stored or storage is unavailable', () => {
    expect(loadSettings(memStore())).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
    const broken = { getItem: () => '{not json', setItem: () => {} };
    expect(loadSettings(broken)).toEqual(DEFAULT_SETTINGS);
  });

  it('round-trips through storage', () => {
    const store = memStore();
    const s = { ...DEFAULT_SETTINGS, fovDeg: 103, preset: 'low' as const, showFps: true };
    s.input = { ...s.input, sensitivity: 1.25, invertY: true, adsMode: 'toggle' };
    saveSettings(store, s);
    expect(store.m.has(SETTINGS_KEY)).toBe(true);
    expect(loadSettings(store)).toEqual(s);
  });

  it('damage numbers default on, persist when turned off, and repair bad values', () => {
    expect(DEFAULT_SETTINGS.showDamageNumbers).toBe(true);
    expect(sanitizeSettings({}).showDamageNumbers).toBe(true);
    expect(sanitizeSettings({ showDamageNumbers: 'no' }).showDamageNumbers).toBe(true);
    const store = memStore();
    saveSettings(store, { ...DEFAULT_SETTINGS, showDamageNumbers: false });
    expect(loadSettings(store).showDamageNumbers).toBe(false);
  });

  it('clamps and repairs bad values field by field', () => {
    const s = sanitizeSettings({
      fovDeg: 200,
      preset: 'ultra',
      showPing: 'yes',
      input: {
        sensitivity: -3,
        adsMode: 'press',
        bindings: { jump: ['KeyF'], fire: 'Mouse0', back: [1] },
      },
    });
    expect(s.fovDeg).toBe(110);
    expect(s.preset).toBe(DEFAULT_SETTINGS.preset);
    expect(s.showPing).toBe(true);
    expect(s.input.sensitivity).toBe(0.1);
    expect(s.input.adsMode).toBe('hold');
    expect(s.input.bindings.jump).toEqual(['KeyF']);
    expect(s.input.bindings.fire).toEqual(DEFAULT_BINDINGS.fire);
    expect(s.input.bindings.back).toEqual(DEFAULT_BINDINGS.back);
  });

  it('volumes default to 70 % and are clamped to 0..100 whole percents', () => {
    expect(DEFAULT_SETTINGS.masterVolume).toBe(70);
    expect(DEFAULT_SETTINGS.sfxVolume).toBe(70);
    const s = sanitizeSettings({ masterVolume: 150, sfxVolume: 33.6 });
    expect(s.masterVolume).toBe(100);
    expect(s.sfxVolume).toBe(34);
    expect(sanitizeSettings({ masterVolume: 'loud' }).masterVolume).toBe(70);
    expect(sanitizeSettings({ sfxVolume: -5 }).sfxVolume).toBe(0);
  });

  it('controller settings: defaults, clamping, and old saves without them', () => {
    expect(DEFAULT_SETTINGS.input.pad).toEqual({
      lookSensitivity: 200,
      adsMult: 1,
      moveDeadzone: 0.15,
      lookDeadzone: 0.12,
      aimAssist: true,
      aimAssistStrength: 100,
    });
    // A save from before controller support has no `pad`.
    expect(sanitizeSettings({ input: { sensitivity: 3 } }).input.pad).toEqual(
      DEFAULT_SETTINGS.input.pad,
    );
    const s = sanitizeSettings({
      input: {
        pad: {
          lookSensitivity: 9999,
          adsMult: 'x',
          moveDeadzone: -1,
          lookDeadzone: 0.2,
          aimAssist: 'yes',
          aimAssistStrength: 250,
        },
      },
    });
    expect(s.input.pad).toEqual({
      lookSensitivity: 600,
      adsMult: 1,
      moveDeadzone: 0,
      lookDeadzone: 0.2,
      aimAssist: true,
      aimAssistStrength: 100,
    });
    expect(
      sanitizeSettings({ input: { pad: { aimAssist: false, aimAssistStrength: 42.4 } } }).input.pad,
    ).toMatchObject({ aimAssist: false, aimAssistStrength: 42 });
    const store = memStore();
    const saved = loadSettings(null);
    saved.input.pad.lookSensitivity = 320;
    saveSettings(store, saved);
    expect(loadSettings(store).input.pad.lookSensitivity).toBe(320);
  });

  it('controller buttons: defaults, round trip, old saves and bad data', () => {
    expect(DEFAULT_SETTINGS.input.padBindings).toEqual(DEFAULT_PAD_BINDINGS);
    // Saves from before custom pad buttons have no `padBindings`.
    expect(sanitizePadBindingsOf({ input: { pad: {} } })).toEqual(DEFAULT_PAD_BINDINGS);
    expect(sanitizePadBindingsOf({ input: { padBindings: 'A' } })).toEqual(DEFAULT_PAD_BINDINGS);
    const store = memStore();
    const s = loadSettings(null);
    s.input.padBindings = rebindPad(s.input.padBindings, 'jump', PadButton.B);
    saveSettings(store, s);
    const back = loadSettings(store);
    expect(back.input.padBindings.jump).toEqual([PadButton.B]);
    expect(back.input.padBindings.crouch).toEqual([PadButton.A]);
    // Start can't be smuggled in through storage.
    expect(
      sanitizePadBindingsOf({ input: { padBindings: { fire: [PadButton.Start] } } }).fire,
    ).toEqual(DEFAULT_PAD_BINDINGS.fire);
  });

  it('never mutates the defaults', () => {
    loadSettings(null).input.padBindings.jump.push(PadButton.Y);
    expect(DEFAULT_SETTINGS.input.padBindings.jump).toEqual([PadButton.A]);
    expect(DEFAULT_PAD_BINDINGS.jump).toEqual([PadButton.A]);
    loadSettings(null).input.pad.adsMult = 0.3;
    expect(DEFAULT_SETTINGS.input.pad.adsMult).toBe(1);
    const s = loadSettings(null);
    s.input.bindings.jump.push('KeyX');
    expect(DEFAULT_SETTINGS.input.bindings.jump).not.toContain('KeyX');
    expect(DEFAULT_BINDINGS.jump).not.toContain('KeyX');
  });

  it('rebind makes the key primary and removes it from other actions', () => {
    const b = rebind(DEFAULT_BINDINGS, 'jump', 'KeyC');
    expect(b.jump[0]).toBe('KeyC');
    expect(b.crouch).not.toContain('KeyC');
    expect(DEFAULT_BINDINGS.crouch).toContain('KeyC');
  });

  it('labels keys readably', () => {
    expect(keyLabel('KeyW')).toBe('W');
    expect(keyLabel('Digit3')).toBe('3');
    expect(keyLabel('Mouse0')).toBe('Left click');
    expect(keyLabel('ShiftLeft')).toBe('Shift');
    expect(keyLabel('WheelUp')).toBe('Wheel up');
    expect(keyLabel('Space')).toBe('Space');
  });
});
