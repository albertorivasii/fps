// Browser side of the gamepad: polls `navigator.getGamepads()` once per animation frame and feeds
// PadMapper. Create it before the game starts its own frame loop: requestAnimationFrame callbacks run
// in registration order, so the pad is read before the game samples input and draws the camera.
import { PadCapture, PadMapper } from './gamepad';
import type { GamepadLike, PadTarget } from './gamepad';
import { isBindablePadButton } from './padBindings';

export interface GamepadDriverOptions {
  /** True while the game should take pad input (in play, no menu, chat closed). */
  inPlay(): boolean;
  /** Start was pressed (in or out of play). */
  onStart?(): void;
}

/** The controller in use: the first connected one with the standard mapping, else the first one. */
export function pickGamepad(pads: readonly (GamepadLike | null)[]): GamepadLike | null {
  let first: GamepadLike | null = null;
  for (const p of pads) {
    if (!p) continue;
    if (p.mapping === 'standard') return p;
    first ??= p;
  }
  return first;
}

function readPads(): readonly (GamepadLike | null)[] {
  try {
    return typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
  } catch {
    return []; // blocked by a permissions policy
  }
}

/** Id of the connected controller, or null. */
export function connectedGamepadId(): string | null {
  return pickGamepad(readPads())?.id ?? null;
}

/** Calls `cb` when a controller connects or disconnects. Returns the unsubscribe. */
export function onGamepadConnection(cb: () => void): () => void {
  window.addEventListener('gamepadconnected', cb);
  window.addEventListener('gamepaddisconnected', cb);
  return () => {
    window.removeEventListener('gamepadconnected', cb);
    window.removeEventListener('gamepaddisconnected', cb);
  };
}

/**
 * Settings "rebind": polls the pad until one bindable button is pressed (`done(button)`), or Start /
 * the 5 s timeout cancels (`done(null)`). Returns a cancel function (e.g. Esc) that calls nothing.
 */
export function capturePadButton(done: (button: number | null) => void): () => void {
  const capture = new PadCapture(isBindablePadButton);
  let raf = 0;
  let live = true;
  const frame = (now: number): void => {
    if (!live) return;
    const r = capture.update(pickGamepad(readPads()), now);
    if (r.kind === 'pending') {
      raf = requestAnimationFrame(frame);
      return;
    }
    live = false;
    done(r.kind === 'button' ? r.button : null);
  };
  raf = requestAnimationFrame(frame);
  return () => {
    live = false;
    cancelAnimationFrame(raf);
  };
}

export class GamepadDriver {
  /** The InputState pad input goes to (the current game's), or null between games. */
  target: PadTarget | null = null;
  private readonly mapper = new PadMapper();
  private raf = 0;
  private last = 0;
  /** Skip polling until a controller has shown up (browsers fire this on its first button press). */
  private seen = false;
  /** Keep updating for a frame after the pad goes away so the mapper releases what it held. */
  private mapperActive = false;
  private readonly offConnection: () => void;

  constructor(private readonly opts: GamepadDriverOptions) {
    this.seen = connectedGamepadId() !== null;
    this.offConnection = onGamepadConnection(() => {
      this.seen = connectedGamepadId() !== null;
    });
    this.raf = requestAnimationFrame(this.frame);
  }

  private readonly frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = this.last ? (now - this.last) / 1000 : 0;
    this.last = now;
    if (!this.seen && !this.mapperActive) return;
    const pad = pickGamepad(readPads());
    // A background tab keeps reporting the last state in some browsers: never play unfocused.
    const inPlay = document.hasFocus() && this.opts.inPlay();
    const r = this.mapper.update(this.target, pad, dt, inPlay);
    this.mapperActive = pad !== null;
    if (r.start) this.opts.onStart?.();
  };

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.offConnection();
    this.target?.padReleaseAll();
    this.target = null;
  }
}
