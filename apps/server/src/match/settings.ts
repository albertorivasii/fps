// Host settings validation (doc 06 ranges, from config/match.ts).
import { SETTINGS, isMapId } from '@game/shared';
import type { MatchSettings } from '@game/shared';

const inRange = (v: number, r: { min: number; max: number; step: number }) =>
  Number.isInteger(v) && v >= r.min && v <= r.max && (v - r.min) % r.step === 0;

/**
 * Returns clean settings, or null if anything is out of range. The map must be registered in
 * packages/shared/src/maps (the lobby can't pick a map whose JSON hasn't landed yet).
 */
export function validateSettings(s: MatchSettings): MatchSettings | null {
  if (!isMapId(s.map)) return null;
  if (!inRange(s.scoreLimit, SETTINGS.scoreLimit)) return null;
  if (!inRange(s.timeLimitSec, SETTINGS.timeLimitSec)) return null;
  return { map: s.map, scoreLimit: s.scoreLimit, timeLimitSec: s.timeLimitSec };
}
