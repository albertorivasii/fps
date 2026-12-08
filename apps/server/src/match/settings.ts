// Host settings validation (doc 06 ranges, from config/match.ts).
import { DEFAULT_GAME_MODE, SETTINGS, isGameModeId, isMapId, scoreLimitRange } from '@game/shared';
import type { MatchSettings } from '@game/shared';

const inRange = (v: number, r: { min: number; max: number; step: number }) =>
  Number.isInteger(v) && v >= r.min && v <= r.max && (v - r.min) % r.step === 0;

/**
 * Returns clean settings, or null if anything is out of range. The map must be registered in
 * packages/shared/src/maps (the lobby can't pick a map whose JSON hasn't landed yet).
 */
export function validateSettings(s: MatchSettings): MatchSettings | null {
  const mode = s.mode ?? DEFAULT_GAME_MODE;
  if (!isGameModeId(mode)) return null;
  if (!isMapId(s.map)) return null;
  // v14: the score limit is a player's kills in FFA and a team's kills in TDM, each with its range.
  if (!inRange(s.scoreLimit, scoreLimitRange(mode))) return null;
  if (!inRange(s.timeLimitSec, SETTINGS.timeLimitSec)) return null;
  return { mode, map: s.map, scoreLimit: s.scoreLimit, timeLimitSec: s.timeLimitSec };
}
