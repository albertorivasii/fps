// One full player step: movement then weapons, in the order both client prediction and the server use.
import { TICK_DT } from '../config';
import { stepMovement } from './movement';
import type { PhysicsWorld } from './physics';
import type { InputCmd, PlayerState, WeaponStepResult } from './types';
import { stepThrow } from './throwables';
import { stepWeapon } from './weapons';

/**
 * Simulates one input for one player at server tick `tick`: `stepMovement`, then `stepWeapon`, then
 * `stepThrow` (v11 throwables), then `prevButtons = input.buttons`. Client prediction and the server both call only this, so the order
 * always matches. Shield regen is separate (`regenShield`, server only).
 */
export function stepPlayer(
  state: PlayerState,
  input: InputCmd,
  world: PhysicsWorld,
  tick: number,
): WeaponStepResult {
  stepMovement(state, input, world, TICK_DT, tick);
  const result = stepWeapon(state, input, tick);
  result.thrown = stepThrow(state, input, tick);
  state.prevButtons = input.buttons;
  return result;
}
