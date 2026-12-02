import type { PhysicsWorld } from './physics';
import type { InputCmd, PlayerState } from './types';

/**
 * Advances one player's movement by one input. Deterministic. Mutates `state` in place
 * (clone first with `clonePlayerState` if you need the old state, e.g. for prediction replay).
 *
 * Applies: look (yaw/pitch from input, pitch clamped to LOOK.maxPitchDeg), walk/sprint/crouch speeds
 * (with ADS and weapon multipliers), ground accel/friction, jump, gravity, air control, step-up,
 * mantle, ladders, and stand-up blocking. Uses only numbers from config/player.ts.
 *
 * `tick` is the server tick this input is simulated at (mantles are timed in absolute ticks, like weapons).
 *
 * TODO(track C): implement. Currently only copies the look angles.
 */
export function stepMovement(
  state: PlayerState,
  input: InputCmd,
  world: PhysicsWorld,
  dt: number,
  tick: number,
): void {
  void world;
  void dt;
  void tick;
  state.yaw = input.yaw;
  state.pitch = input.pitch;
}
