import type { InputCmd, PlayerState, WeaponStepResult } from './types';

/**
 * Advances the weapon state machine by one input at server tick `tick`. Deterministic. Mutates `state`.
 *
 * Covers: fire timing per fire mode (auto / semi / bolt), ammo, reload (R or empty mag; cancelled by
 * sprint, swap, mantle), ADS progress, primary <-> pistol swap, sprint-out delay, no firing on ladders
 * or while mantling, melee cooldown, auto-swap when out of all ammo, and ending spawn protection on fire.
 * Spread and recoil are seeded with `hash(state.id, shotIndex)` from math/rng.ts.
 *
 * TODO(track C): implement. Currently never fires.
 */
export function stepWeapon(state: PlayerState, input: InputCmd, tick: number): WeaponStepResult {
  void state;
  void input;
  void tick;
  return {
    shots: [],
    melee: false,
    reloadStarted: false,
    reloadFinished: false,
    swapStarted: false,
  };
}
