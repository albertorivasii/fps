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
} as const;

export type ButtonName = keyof typeof Button;

/** All defined bits. The server should mask unknown bits off. */
export const BUTTONS_MASK = (1 << 11) - 1;

export const hasButton = (buttons: number, b: number): boolean => (buttons & b) !== 0;

/** True on the tick a button goes from up to down. */
export const pressed = (buttons: number, prevButtons: number, b: number): boolean =>
  (buttons & b) !== 0 && (prevButtons & b) === 0;
