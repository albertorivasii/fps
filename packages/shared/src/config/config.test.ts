import { describe, expect, it } from 'vitest';
import {
  HEALTH,
  MELEE,
  TOTAL_HP,
  WEAPONS,
  MOVEMENT,
  SNAPSHOT_EVERY_N_TICKS,
  DROPS,
  secToTicks,
  MAX_PLAYERS,
  PLAYER_COLORS,
  PLAYER_COLOR_NAMES,
  isPlayerColor,
  SETTINGS,
  TDM,
  TEAM_IDS,
  isGameModeId,
  isTeamId,
  scoreLimitRange,
} from './index';

// Cross-checks the derived rows of the doc 08 stat table against the config numbers.
const shotsToKill = (dmg: number) => Math.ceil(TOTAL_HP / dmg - 1e-9);

describe('weapon config matches doc 08', () => {
  it.each([
    ['sniper', 1, 1],
    ['ar', 4, 3], // D190 (D168 5/3, D167 4/3, D161 3/2, D147 5/4)
    ['smg', 4, 3], // S9 (was 6/4, D147)
    ['pistol', 5, 4],
  ] as const)('%s shots to kill body/head = %i/%i', (id, body, head) => {
    const w = WEAPONS[id];
    expect(shotsToKill(w.bodyDamage)).toBe(body);
    expect(shotsToKill(w.bodyDamage * w.headMultiplier)).toBe(head);
  });

  it('player HP is 50 shield + 100 health, refilling the shield in 2 s', () => {
    expect(HEALTH.maxShield).toBe(50);
    expect(HEALTH.maxHealth).toBe(100);
    expect(TOTAL_HP).toBe(150);
    expect(HEALTH.maxShield / HEALTH.shieldRegenPerSec).toBe(2);
  });

  it('melee is 100 damage: it breaks a full shield, and two hits kill', () => {
    expect(MELEE.damage).toBe(100);
    expect(MELEE.damage).toBeGreaterThanOrEqual(HEALTH.maxShield);
    expect(MELEE.damage).toBeLessThan(TOTAL_HP);
    expect(Math.ceil(TOTAL_HP / MELEE.damage)).toBe(2);
  });

  it('derived movement and tick numbers are consistent', () => {
    expect(MOVEMENT.jumpVelocity ** 2 / (2 * MOVEMENT.gravity)).toBeCloseTo(MOVEMENT.jumpHeight);
    expect(SNAPSHOT_EVERY_N_TICKS).toBe(2);
    expect(secToTicks(DROPS.interactHoldSec)).toBe(DROPS.interactHoldTicks);
  });
});

describe('player colors', () => {
  it('has a distinct, valid color for every player slot, plus spares to choose from', () => {
    expect(PLAYER_COLORS.length).toBeGreaterThan(MAX_PLAYERS);
    expect(PLAYER_COLOR_NAMES.length).toBe(PLAYER_COLORS.length);
    expect(new Set(PLAYER_COLORS.map((c) => c.toLowerCase())).size).toBe(PLAYER_COLORS.length);
    for (const c of PLAYER_COLORS) expect(c).toMatch(/^#[0-9a-f]{6}$/i);
    // The original six client colors keep their indexes.
    expect(PLAYER_COLORS.slice(0, 6)).toEqual([
      '#e6492d',
      '#2d8ae6',
      '#3fbf5a',
      '#e6c22d',
      '#a64ce6',
      '#e67e2d',
    ]);
  });

  it('isPlayerColor accepts palette indexes only', () => {
    expect(isPlayerColor(0)).toBe(true);
    expect(isPlayerColor(PLAYER_COLORS.length - 1)).toBe(true);
    for (const bad of [-1, PLAYER_COLORS.length, 1.5, '1', null, undefined, NaN])
      expect(isPlayerColor(bad)).toBe(false);
  });
});

describe('Team Deathmatch config (s16)', () => {
  it('has two teams and mode ids', () => {
    expect(TEAM_IDS).toEqual(['red', 'blue']);
    expect(isTeamId('red') && isTeamId('blue')).toBe(true);
    expect(isTeamId('green')).toBe(false);
    expect(isGameModeId('ffa') && isGameModeId('tdm')).toBe(true);
    expect(isGameModeId('ctf')).toBe(false);
  });
  it('team score limit defaults to 40 within its range', () => {
    const r = SETTINGS.teamScoreLimit;
    expect(r.default).toBe(40);
    expect(r.default >= r.min && r.default <= r.max && (r.default - r.min) % r.step === 0).toBe(
      true,
    );
    expect(scoreLimitRange('tdm')).toBe(r);
    expect(scoreLimitRange('ffa')).toBe(SETTINGS.scoreLimit);
    expect(scoreLimitRange(undefined)).toBe(SETTINGS.scoreLimit);
  });
  it('friendly fire is off and teams may differ by one', () => {
    expect(TDM.friendlyFire).toBe(false);
    expect(TDM.maxImbalance).toBe(1);
  });
});
