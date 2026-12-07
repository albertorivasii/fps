// Gamepad feel numbers (doc 07 "Controller"). Client-only: they shape the stick into the same
// moveX/moveZ and yaw/pitch an InputCmd already carries, so the server and the sim never see them.

export const GAMEPAD = {
  /** Radial deadzone of the left (move) stick, as a fraction of full deflection. */
  moveDeadzone: 0.15,
  /** Radial deadzone of the right (look) stick. */
  lookDeadzone: 0.12,
  /** Move stick response: 1 = linear past the deadzone. */
  moveExponent: 1,
  /** Look stick response curve: speed = deflection^exponent, so small deflections aim finely. */
  lookExponent: 2,
  /** Hip look speed at full deflection, degrees per second (before zoom-matched ADS scaling). */
  lookSensitivity: 200,
  /** Extra look multiplier while aiming, on top of the zoom-matched scaling (same idea as the mouse's). */
  adsMult: 1,
  /** LT / RT count as pressed at this analog value. */
  triggerThreshold: 0.3,
  /** Other analog buttons (some pads report face buttons as analog) count as pressed at this value. */
  buttonThreshold: 0.5,
  /** Toggled sprint (L3) ends once the forward stick drops below this (after the deadzone). */
  sprintReleaseForward: 0.3,
  /** Longest frame used for look integration (s), so a hitch doesn't spin the view. */
  maxFrameDt: 0.1,
} as const;

/** Settings ranges for the Controller section. */
export const PAD_LOOK_SENS_RANGE = { min: 40, max: 600, step: 10 } as const;
export const PAD_ADS_MULT_RANGE = { min: 0.2, max: 2, step: 0.05 } as const;
export const PAD_DEADZONE_RANGE = { min: 0, max: 0.4, step: 0.01 } as const;

/** W3C "standard" gamepad mapping (Xbox names; PlayStation: A=Cross, B=Circle, X=Square, Y=Triangle). */
export const PadButton = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  Back: 8,
  Start: 9,
  L3: 10,
  R3: 11,
  Up: 12,
  Down: 13,
  Left: 14,
  Right: 15,
} as const;

/** Standard-mapping axes: left stick X/Y, right stick X/Y. +Y is the stick pulled down. */
export const PadAxis = { LX: 0, LY: 1, RX: 2, RY: 3 } as const;
