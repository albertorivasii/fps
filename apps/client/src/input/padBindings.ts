// Controller button bindings (doc 07 "Controller", doc 11 Settings). DOM-free and data-only: the
// mapper (gamepad.ts) reads them, the settings screen rebinds them. Buttons are W3C standard-mapping
// indexes (gamepadConfig.ts PadButton); LT/RT count as buttons past the trigger threshold.
//
// The sticks are fixed (left = move, right = look), so the four movement actions have no pad entry.
// Every other Action must have an entry in DEFAULT_PAD_BINDINGS (the compiler enforces it), and that
// entry is all a new action needs: the settings list, validation and the mapper pick it up from there.
import type { Action } from './bindings';
import { PadButton } from './gamepadConfig';

/** Actions on the sticks, not on buttons. */
export type StickAction = 'forward' | 'back' | 'left' | 'right';
/** Every action a pad button can trigger. */
export type PadAction = Exclude<Action, StickAction>;
/** Action -> standard-mapping button indexes. Empty = unbound on the pad. */
export type PadBindings = Record<PadAction, number[]>;

/** The CoD-like default layout (doc 07 table, D164). Add new actions here (one line each). */
export const DEFAULT_PAD_BINDINGS: PadBindings = {
  fire: [PadButton.RT],
  ads: [PadButton.LT],
  jump: [PadButton.A],
  crouch: [PadButton.B],
  // Toggled on by a press; the D165 rules end it (gamepad.ts).
  sprint: [PadButton.L3],
  // Reload and interact share X on purpose: a press reloads, holding interacts (D165).
  reload: [PadButton.X],
  interact: [PadButton.X],
  melee: [PadButton.RB],
  switchWeapon: [PadButton.Y],
  selectPrimary: [],
  selectPistol: [],
  selectSpecial: [PadButton.Up],
  scoreboard: [PadButton.Back],
  throwGrenade: [PadButton.LB],
  throwKnife: [PadButton.Right],
};

/** Pad actions in settings-list order (the default table's order). */
export const PAD_ACTIONS = Object.keys(DEFAULT_PAD_BINDINGS) as PadAction[];

/** Start is reserved for the Esc menu; Home/Guide (16) is often taken by the OS. */
export const PAD_RESERVED_BUTTONS: readonly number[] = [PadButton.Start];

/** Buttons that may be bound: the 16 standard-mapping buttons except Start. */
export const BINDABLE_PAD_BUTTONS: readonly number[] = Object.values(PadButton).filter(
  (b) => !PAD_RESERVED_BUTTONS.includes(b),
);

/** Most buttons one action keeps (the settings screen assigns one; saves may hold more). */
export const MAX_PAD_BUTTONS_PER_ACTION = 3;

/** Action pairs allowed on the same button (D165: X = reload on press, interact while held). */
const SHAREABLE: ReadonlyArray<readonly [PadAction, PadAction]> = [['reload', 'interact']];

/** Whether two different actions may share one button. */
export function canSharePadButton(a: PadAction, b: PadAction): boolean {
  return SHAREABLE.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
}

export function isBindablePadButton(b: unknown): b is number {
  return typeof b === 'number' && BINDABLE_PAD_BUTTONS.includes(b);
}

export function clonePadBindings(b: PadBindings): PadBindings {
  const out = {} as PadBindings;
  for (const a of PAD_ACTIONS) out[a] = [...(b[a] ?? [])];
  return out;
}

/** Reverse lookup: button -> the actions bound to it. */
export function indexPadBindings(b: PadBindings): Map<number, PadAction[]> {
  const out = new Map<number, PadAction[]>();
  for (const a of PAD_ACTIONS) {
    for (const btn of b[a] ?? []) {
      const list = out.get(btn);
      if (list) {
        if (!list.includes(a)) list.push(a);
      } else out.set(btn, [a]);
    }
  }
  return out;
}

/** Whether `button` is free for `action`: no other action uses it, except one it may share with. */
function freeFor(b: PadBindings, action: PadAction, button: number): boolean {
  return PAD_ACTIONS.every(
    (o) => o === action || canSharePadButton(o, action) || !b[o].includes(button),
  );
}

/** True when no button triggers two actions that may not share it. */
export function padBindingsConsistent(b: PadBindings): boolean {
  for (const actions of indexPadBindings(b).values())
    for (let i = 0; i < actions.length; i++)
      for (let j = i + 1; j < actions.length; j++)
        if (!canSharePadButton(actions[i]!, actions[j]!)) return false;
  return true;
}

/**
 * Binds `button` to `action` (replacing its buttons). Conflicts swap: an action that used `button`
 * takes `action`'s old button(s) instead, where they are free for it; otherwise it is left unbound
 * (e.g. the old button is still held by the reload/interact partner). Reload and interact may share.
 * Start and unknown buttons are refused (returns an unchanged copy). Never mutates `b`.
 */
export function rebindPad(b: PadBindings, action: PadAction, button: number): PadBindings {
  const out = clonePadBindings(b);
  if (!isBindablePadButton(button)) return out;
  const old = out[action].filter((x) => x !== button);
  out[action] = [button];
  for (const other of PAD_ACTIONS) {
    if (other === action || canSharePadButton(other, action) || !out[other].includes(button))
      continue;
    out[other] = out[other].filter((x) => x !== button);
    for (const o of old) if (!out[other].includes(o) && freeFor(out, other, o)) out[other].push(o);
  }
  return out;
}

/** Removes every button from `action` (unbound on the pad). */
export function clearPadBinding(b: PadBindings, action: PadAction): PadBindings {
  const out = clonePadBindings(b);
  out[action] = [];
  return out;
}

/**
 * Validates untrusted JSON (localStorage) into complete bindings. Per action: a valid saved list is
 * kept; a missing or invalid one gets its default, minus buttons already taken (so an action added
 * after the save can't collide with the player's own binds). If the saved lists conflict with each
 * other (a hand-edited save), the whole layout falls back to the defaults.
 */
export function sanitizePadBindings(raw: unknown): PadBindings {
  const r = (typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : {}) as Record<
    string,
    unknown
  >;
  const out = {} as PadBindings;
  const missing: PadAction[] = [];
  for (const a of PAD_ACTIONS) {
    const v = r[a];
    if (Array.isArray(v) && v.every(isBindablePadButton))
      out[a] = [...new Set(v as number[])].slice(0, MAX_PAD_BUTTONS_PER_ACTION);
    else {
      out[a] = [];
      missing.push(a);
    }
  }
  if (!padBindingsConsistent(out)) return clonePadBindings(DEFAULT_PAD_BINDINGS);
  for (const a of missing) out[a] = DEFAULT_PAD_BINDINGS[a].filter((btn) => freeFor(out, a, btn));
  return out;
}

/** Button names: Xbox first, PlayStation in parentheses where it differs. */
const PAD_BUTTON_LABEL: Record<number, string> = {
  [PadButton.A]: 'A (Cross)',
  [PadButton.B]: 'B (Circle)',
  [PadButton.X]: 'X (Square)',
  [PadButton.Y]: 'Y (Triangle)',
  [PadButton.LB]: 'LB (L1)',
  [PadButton.RB]: 'RB (R1)',
  [PadButton.LT]: 'LT (L2)',
  [PadButton.RT]: 'RT (R2)',
  [PadButton.Back]: 'View (Share)',
  [PadButton.Start]: 'Menu (Options)',
  [PadButton.L3]: 'LS click (L3)',
  [PadButton.R3]: 'RS click (R3)',
  [PadButton.Up]: 'D-pad up',
  [PadButton.Down]: 'D-pad down',
  [PadButton.Left]: 'D-pad left',
  [PadButton.Right]: 'D-pad right',
};

/** 0 -> "A (Cross)", 12 -> "D-pad up". */
export function padButtonLabel(button: number): string {
  return PAD_BUTTON_LABEL[button] ?? `Button ${button}`;
}

/** [0, 2] -> "A (Cross), X (Square)"; unbound -> "—". */
export function padButtonsLabel(buttons: readonly number[]): string {
  return buttons.map(padButtonLabel).join(', ') || '—';
}
