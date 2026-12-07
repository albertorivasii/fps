// `Input.buttons` bitmask (doc 04).
export const Button = {
  Fire: 1 << 0,
  Ads: 1 << 1,
  Jump: 1 << 2,
  Crouch: 1 << 3,
  Sprint: 1 << 4,
  Reload: 1 << 5,
  Melee: 1 << 6,
  Interact: 1 << 7,
  SwitchWeapon: 1 << 8,
  SelectPrimary: 1 << 9,
  SelectPistol: 1 << 10,
  /** Select the special-slot gun (the Rocket Launcher pickup since v12), if carried. */
  SelectSpecial: 1 << 11,
  /** v11: throw a sticky grenade (on press). */
  ThrowGrenade: 1 << 12,
  /** v11: throw a knife (on press). */
  ThrowKnife: 1 << 13,
} as const;

export type ButtonName = keyof typeof Button;

/** All defined bits. The server should mask unknown bits off. */
export const BUTTONS_MASK = (1 << 14) - 1;

export const hasButton = (buttons: number, b: number): boolean => (buttons & b) !== 0;

/** True on the tick a button goes from up to down. */
export const pressed = (buttons: number, prevButtons: number, b: number): boolean =>
  (buttons & b) !== 0 && (prevButtons & b) === 0;
