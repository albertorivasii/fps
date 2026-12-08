import { describe, expect, it } from 'vitest';
import type { LobbyStateData } from '@game/shared';
import { TeamView } from './teams';

const lobby = (mode: 'ffa' | 'tdm'): Pick<LobbyStateData, 'players' | 'settings'> => ({
  settings: { mode, map: 'drydock', scoreLimit: 40, timeLimitSec: 600 },
  players: [
    { id: 1, nickname: 'Ace', cls: 'ar', color: 0, ...(mode === 'tdm' ? { team: 'red' } : {}) },
    { id: 2, nickname: 'Bo', cls: 'ar', color: 1, ...(mode === 'tdm' ? { team: 'blue' } : {}) },
    { id: 3, nickname: 'Cyd', cls: 'ar', color: 2, ...(mode === 'tdm' ? { team: 'red' } : {}) },
  ],
});

describe('TeamView (v14)', () => {
  it('knows teammates and gives them nameplates; enemies and I get none', () => {
    const t = new TeamView();
    t.update(lobby('tdm'), 1);
    expect(t.active).toBe(true);
    expect(t.myTeam).toBe('red');
    expect(t.isMate(3)).toBe(true);
    expect(t.isMate(2)).toBe(false);
    expect(t.isMate(1)).toBe(false);
    expect(t.nameplate(3)).toBe('Cyd');
    expect(t.nameplate(2)).toBeNull();
    expect(t.teamOf(2)).toBe('blue');
  });

  it('has no teams in FFA', () => {
    const t = new TeamView();
    t.update(lobby('tdm'), 1);
    t.update(lobby('ffa'), 1);
    expect(t.active).toBe(false);
    expect(t.isMate(3)).toBe(false);
    expect(t.teamOf(1)).toBeUndefined();
    expect(t.nameplate(3)).toBeNull();
  });
});
