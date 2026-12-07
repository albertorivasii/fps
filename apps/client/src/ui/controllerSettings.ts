// Settings screen "Controller" section (doc 11): stick look speed, ADS multiplier, deadzones and
// the connected controller. Invert Y is the shared setting in the main grid.
import {
  PAD_ADS_MULT_RANGE,
  PAD_DEADZONE_RANGE,
  PAD_LOOK_SENS_RANGE,
} from '../input/gamepadConfig';
import { connectedGamepadId, onGamepadConnection } from '../input/gamepadDriver';
import type { PadSettings } from '../input/inputState';
import { h, setText } from './dom';
import type { ClientSettings } from './types';

/** The status line of the settings form currently shown (the form is rebuilt on every change). */
let statusEl: HTMLElement | null = null;
let listening = false;

export function controllerStatusText(id: string | null): string {
  return id ? `Controller connected: ${id}` : 'No controller detected (press a button on it).';
}

function updateStatus(): void {
  if (statusEl) setText(statusEl, controllerStatusText(connectedGamepadId()));
}

/** Builds the Controller heading + grid for settings `s`; `change` saves a new ClientSettings. */
export function controllerSection(
  s: ClientSettings,
  change: (next: ClientSettings) => void,
): HTMLElement[] {
  if (!listening) {
    listening = true;
    onGamepadConnection(updateStatus); // page lifetime; one listener for every rebuild
  }
  const withPad = (patch: Partial<PadSettings>): ClientSettings => ({
    ...s,
    input: { ...s.input, pad: { ...s.input.pad, ...patch } },
  });
  const range = (
    label: string,
    value: number,
    r: { min: number; max: number; step: number },
    set: (v: number) => ClientSettings,
  ) => {
    const out = h('span', { class: 'muted', text: String(value) });
    const input = h('input', {
      type: 'range',
      min: r.min,
      max: r.max,
      step: r.step,
      value,
      oninput: (e) => setText(out, (e.target as HTMLInputElement).value),
      onchange: (e) => change(set(Number((e.target as HTMLInputElement).value))),
    });
    return [h('div', { text: label }), input, out];
  };
  const p = s.input.pad;
  statusEl = h('div', { class: 'muted', style: 'margin-bottom:8px' });
  updateStatus();
  return [
    h('h2', { text: 'Controller', style: 'margin-top:18px' }),
    statusEl,
    h(
      'div',
      { class: 'grid' },
      ...range('Look speed (°/s)', p.lookSensitivity, PAD_LOOK_SENS_RANGE, (v) =>
        withPad({ lookSensitivity: v }),
      ),
      ...range('ADS look ×', p.adsMult, PAD_ADS_MULT_RANGE, (v) => withPad({ adsMult: v })),
      ...range('Move deadzone', p.moveDeadzone, PAD_DEADZONE_RANGE, (v) =>
        withPad({ moveDeadzone: v }),
      ),
      ...range('Look deadzone', p.lookDeadzone, PAD_DEADZONE_RANGE, (v) =>
        withPad({ lookDeadzone: v }),
      ),
    ),
    h('div', {
      class: 'muted',
      style: 'margin-top:6px;font-size:12px',
      text:
        'LS move · L3 sprint · RS look · LT aim · RT fire · A jump · B crouch · X reload (hold: pick up) · ' +
        'Y swap · RB melee · D-pad ↑ shotgun · Start menu · View/Back scoreboard. Invert Y applies too.',
    }),
  ];
}
