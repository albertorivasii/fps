// Settings screen "Controller" section (doc 11): stick look speed, ADS multiplier, deadzones, the
// connected controller and the button bindings. Invert Y is the shared setting in the main grid.
import type { Action } from '../input/bindings';
import { PAD_CAPTURE_TIMEOUT_MS } from '../input/gamepad';
import {
  AIM_ASSIST_STRENGTH_RANGE,
  PAD_ADS_MULT_RANGE,
  PAD_DEADZONE_RANGE,
  PAD_LOOK_SENS_RANGE,
  PadButton,
} from '../input/gamepadConfig';
import { capturePadButton, connectedGamepadId, onGamepadConnection } from '../input/gamepadDriver';
import type { PadSettings } from '../input/inputState';
import {
  DEFAULT_PAD_BINDINGS,
  PAD_ACTIONS,
  clonePadBindings,
  padButtonLabel,
  padButtonsLabel,
  rebindPad,
} from '../input/padBindings';
import type { PadAction, PadBindings } from '../input/padBindings';
import { h, setText } from './dom';
import type { ClientSettings } from './types';

/** The status line of the settings form currently shown (the form is rebuilt on every change). */
let statusEl: HTMLElement | null = null;
let listening = false;

/** Rebind in progress: the action waiting for a pad button, and how to stop waiting. */
let capturing: PadAction | null = null;
let stopCapture: (() => void) | null = null;
/** The latest form's settings, save callback and list redraw (forms get rebuilt mid-capture). */
let latest: { s: ClientSettings; change: (next: ClientSettings) => void } | null = null;
let redraw: (() => void) | null = null;

const CAPTURE_TEXT = `Press a controller button… (Esc cancels, ${PAD_CAPTURE_TIMEOUT_MS / 1000} s)`;

export function controllerStatusText(id: string | null): string {
  return id ? `Controller connected: ${id}` : 'No controller detected (press a button on it).';
}

function updateStatus(): void {
  if (statusEl) setText(statusEl, controllerStatusText(connectedGamepadId()));
}

function withPadBindings(s: ClientSettings, padBindings: PadBindings): ClientSettings {
  return { ...s, input: { ...s.input, padBindings } };
}

function endCapture(): void {
  stopCapture?.();
  stopCapture = null;
  capturing = null;
}

/** Waits for a pad button for `action`. Esc, Start or the 5 s timeout cancel. */
function startCapture(action: PadAction): void {
  endCapture();
  capturing = action;
  redraw?.();
  const onKey = (e: KeyboardEvent) => {
    if (e.code !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation(); // Esc cancels the rebind, not the settings screen
    finish(null);
  };
  const finish = (button: number | null) => {
    endCapture();
    if (button !== null && latest) {
      const { s, change } = latest;
      change(withPadBindings(s, rebindPad(s.input.padBindings, action, button)));
    } else redraw?.();
  };
  window.addEventListener('keydown', onKey, true);
  const cancelPoll = capturePadButton(finish);
  stopCapture = () => {
    cancelPoll();
    window.removeEventListener('keydown', onKey, true);
  };
}

/** "Controller buttons" list: one row per pad action, click to rebind; Start is fixed. */
function padButtonList(
  s: ClientSettings,
  change: (next: ClientSettings) => void,
  labels: Readonly<Record<Action, string>>,
): HTMLElement[] {
  const list = h('div', { class: 'keys' });
  const draw = () => {
    const rows: HTMLElement[] = [];
    for (const action of PAD_ACTIONS) {
      rows.push(
        h('div', { text: labels[action] }),
        h('button', {
          class: 'small',
          text: capturing === action ? CAPTURE_TEXT : padButtonsLabel(s.input.padBindings[action]),
          title: 'Click, then press a controller button',
          onclick: () => startCapture(action),
        }),
      );
    }
    rows.push(
      h('div', { text: 'Esc menu' }),
      h('div', { class: 'muted', text: `${padButtonLabel(PadButton.Start)}, fixed` }),
    );
    list.replaceChildren(...rows);
  };
  redraw = draw;
  draw();
  return [
    h('h2', { text: 'Controller buttons', style: 'margin-top:14px;font-size:14px' }),
    h('div', {
      class: 'muted',
      style: 'font-size:12px',
      text:
        'Left stick moves and right stick looks (fixed). Picking a button that is in use swaps it ' +
        "with the other action's old button. Reload and interact may share one: a press reloads, " +
        'holding interacts. Sprint toggles on.',
    }),
    list,
    h('button', {
      class: 'small',
      text: 'Reset controller buttons to defaults',
      style: 'margin-top:8px',
      onclick: () => {
        endCapture();
        change(withPadBindings(s, clonePadBindings(DEFAULT_PAD_BINDINGS)));
      },
    }),
  ];
}

/**
 * Builds the Controller heading, grid and button list for settings `s`; `change` saves a new
 * ClientSettings. `labels` names every action (the keyboard list's labels).
 */
export function controllerSection(
  s: ClientSettings,
  change: (next: ClientSettings) => void,
  labels: Readonly<Record<Action, string>>,
): HTMLElement[] {
  latest = { s, change };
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
      h('div', { text: 'Aim assist' }),
      h('input', {
        type: 'checkbox',
        checked: p.aimAssist,
        title:
          'Slows the right stick over an enemy and helps follow a moving one (controller only)',
        onchange: (e) => change(withPad({ aimAssist: (e.target as HTMLInputElement).checked })),
      }),
      h('span'),
      ...range('Aim assist strength (%)', p.aimAssistStrength, AIM_ASSIST_STRENGTH_RANGE, (v) =>
        withPad({ aimAssistStrength: v }),
      ),
    ),
    ...padButtonList(s, change, labels),
  ];
}

/** Stops a pending controller rebind (the settings screen closed). */
export function cancelPadCapture(): void {
  if (capturing === null) return;
  endCapture();
}
