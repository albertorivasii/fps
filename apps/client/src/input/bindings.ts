// Key bindings (doc 07 "Default controls"). Keys are `KeyboardEvent.code` values, so bindings follow
// physical key positions and work on any keyboard layout. Mouse buttons are written as `Mouse0..Mouse4`
// (`MouseEvent.button`), and the wheel as `WheelUp` / `WheelDown`.
// Track F's settings screen rebinds keys by passing a modified copy of DEFAULT_BINDINGS to InputState.

/** Every action the player can bind. Most map to an `InputCmd` button; the rest are client-only UI actions. */
export type Action =
  | 'forward'
  | 'back'
  | 'left'
  | 'right'
  | 'fire'
  | 'ads'
  | 'jump'
  | 'crouch'
  | 'sprint'
  | 'reload'
  | 'melee'
  | 'interact'
  | 'switchWeapon'
  | 'selectPrimary'
  | 'selectPistol'
  | 'selectSpecial'
  | 'scoreboard'
  /** Voice chat (client-only, not an InputCmd button). Handled by voice/, which works in the lobby too. */
  | 'pushToTalk';

export type Bindings = Record<Action, string[]>;

export const DEFAULT_BINDINGS: Bindings = {
  forward: ['KeyW'],
  back: ['KeyS'],
  left: ['KeyA'],
  right: ['KeyD'],
  fire: ['Mouse0'],
  ads: ['Mouse2'],
  jump: ['Space'],
  // C is the default; Ctrl is secondary because Ctrl+W can't be blocked outside fullscreen.
  crouch: ['KeyC', 'ControlLeft'],
  sprint: ['ShiftLeft'],
  reload: ['KeyR'],
  melee: ['KeyV', 'Mouse4'],
  interact: ['KeyE'],
  switchWeapon: ['KeyQ', 'WheelUp', 'WheelDown'],
  selectPrimary: ['Digit1'],
  selectPistol: ['Digit2'],
  // The Super Shotgun pickup, while carried.
  selectSpecial: ['Digit3'],
  scoreboard: ['Tab'],
  // V is melee, so T.
  pushToTalk: ['KeyT'],
};

/** Reverse lookup: input code -> actions bound to it. */
export function indexBindings(b: Bindings): Map<string, Action[]> {
  const out = new Map<string, Action[]>();
  for (const action of Object.keys(b) as Action[]) {
    for (const code of b[action]) {
      const list = out.get(code);
      if (list) list.push(action);
      else out.set(code, [action]);
    }
  }
  return out;
}

export const mouseCode = (button: number): string => `Mouse${button}`;
export const wheelCode = (deltaY: number): string => (deltaY < 0 ? 'WheelUp' : 'WheelDown');
