import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv } from './env';

const base = { INVITE_CODE: 'secret' };

describe('loadEnv', () => {
  it('uses doc 05 defaults', () => {
    const env = loadEnv(base, '/app');
    expect(env).toMatchObject({
      inviteCode: 'secret',
      host: '0.0.0.0',
      port: 8080,
      clientDist: '/app/apps/client/dist',
      maxPlayers: 6,
      minPlayersToStart: 2,
      defaultMap: 'desert-outpost',
      defaultScoreLimit: 20,
      defaultTimeLimitSec: 600,
      tickRate: 60,
      snapshotRate: 30,
      logLevel: 'info',
      trustProxy: 'auto',
      devAutoStart: false,
    });
  });

  it('accepts the committed .env.example values', () => {
    expect(() =>
      loadEnv({
        INVITE_CODE: 'change-me',
        PORT: '8080',
        MAX_PLAYERS: '6',
        MIN_PLAYERS_TO_START: '2',
        DEFAULT_MAP: 'desert-outpost',
        DEFAULT_SCORE_LIMIT: '20',
        DEFAULT_TIME_LIMIT_SEC: '600',
        TICK_RATE: '60',
        SNAPSHOT_RATE: '30',
        LOG_LEVEL: 'info',
      }),
    ).not.toThrow();
  });

  it('refuses to start without INVITE_CODE (missing, empty, or blank)', () => {
    for (const v of [undefined, '', '   ']) {
      expect(() => loadEnv({ INVITE_CODE: v })).toThrow(/INVITE_CODE is required/);
    }
  });

  it('reads PORT and CLIENT_DIST (absolute or relative to cwd)', () => {
    const env = loadEnv({ ...base, PORT: '9000', CLIENT_DIST: 'web' }, '/srv');
    expect(env.port).toBe(9000);
    expect(env.clientDist).toBe('/srv/web');
    expect(loadEnv({ ...base, CLIENT_DIST: '/x/dist' }).clientDist).toBe('/x/dist');
  });

  it('lists every problem at once', () => {
    try {
      loadEnv({ PORT: 'abc', MAX_PLAYERS: '9', DEFAULT_SCORE_LIMIT: '22', LOG_LEVEL: 'loud' });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(EnvError);
      const p = (err as EnvError).problems.join('\n');
      expect(p).toMatch(/INVITE_CODE/);
      expect(p).toMatch(/PORT/);
      expect(p).toMatch(/MAX_PLAYERS/);
      expect(p).toMatch(/DEFAULT_SCORE_LIMIT/);
      expect(p).toMatch(/LOG_LEVEL/);
    }
  });

  it('validates settings ranges and steps from config', () => {
    expect(() => loadEnv({ ...base, DEFAULT_TIME_LIMIT_SEC: '100' })).toThrow(EnvError);
    expect(() => loadEnv({ ...base, DEFAULT_TIME_LIMIT_SEC: '630' })).toThrow(EnvError);
    expect(loadEnv({ ...base, DEFAULT_TIME_LIMIT_SEC: '1200' }).defaultTimeLimitSec).toBe(1200);
    expect(() => loadEnv({ ...base, MIN_PLAYERS_TO_START: '5', MAX_PLAYERS: '4' })).toThrow(
      EnvError,
    );
    expect(loadEnv({ ...base, MIN_PLAYERS_TO_START: '1' }).minPlayersToStart).toBe(1);
  });

  it('accepts lobby map ids and registry ids, rejects others', () => {
    expect(loadEnv({ ...base, DEFAULT_MAP: 'drydock' }).defaultMap).toBe('drydock');
    expect(loadEnv({ ...base, DEFAULT_MAP: 'test-box' }).defaultMap).toBe('test-box');
    expect(() => loadEnv({ ...base, DEFAULT_MAP: 'moon' })).toThrow(EnvError);
  });

  it('parses DEV_AUTOSTART', () => {
    expect(loadEnv({ ...base, DEV_AUTOSTART: '1' }).devAutoStart).toBe(true);
    expect(loadEnv({ ...base, DEV_AUTOSTART: 'false' }).devAutoStart).toBe(false);
    expect(() => loadEnv({ ...base, DEV_AUTOSTART: 'yes' })).toThrow(EnvError);
  });

  it('pins TICK_RATE to shared config and requires SNAPSHOT_RATE to divide it', () => {
    expect(() => loadEnv({ ...base, TICK_RATE: '128' })).toThrow(/TICK_RATE must be 60/);
    expect(() => loadEnv({ ...base, SNAPSHOT_RATE: '25' })).toThrow(/SNAPSHOT_RATE/);
    expect(loadEnv({ ...base, SNAPSHOT_RATE: '20' }).snapshotRate).toBe(20);
  });
});
