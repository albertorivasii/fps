import { describe, expect, it } from 'vitest';
import { maps } from '@game/shared';
import { FfaMode } from './FfaMode';
import type { GameModeContext } from './GameMode';

const ctx: GameModeContext = {
  tick: 0,
  map: maps['test-box'],
  settings: { map: 'test-box', scoreLimit: 20, timeLimitSec: 600 },
  entities: new Map(),
  random: () => 0.99,
  hasLineOfSight: () => false,
};

describe('FfaMode (stub)', () => {
  it('implements the GameMode surface', () => {
    const m = new FfaMode();
    expect(m.id).toBe('ffa');
    expect(m.checkEnd(ctx)).toBeNull();
    expect(m.respawnDelayTicks(ctx, 1)).toBe(120);
    expect(ctx.map.spawns).toContain(m.selectSpawn(ctx, 1));
  });
});
