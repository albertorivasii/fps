import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EnvError, dotEnvPath, findRepoRoot, loadDotEnvFile, loadEnv } from './env';

const base = { INVITE_CODE: 'secret' };

describe('loadEnv', () => {
  it('uses doc 05 defaults', () => {
    const env = loadEnv(base, '/app');
    expect(env).toMatchObject({
      inviteCode: 'secret',
      host: '0.0.0.0',
      port: 8080,
      clientDist: path.resolve('/app/apps/client/dist'),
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
    expect(env.clientDist).toBe(path.resolve('/srv/web'));
    expect(loadEnv({ ...base, CLIENT_DIST: '/x/dist' }).clientDist).toBe(path.resolve('/x/dist'));
  });

  it('defaults CLIENT_DIST to <repo root>/apps/client/dist, falling back to cwd', () => {
    // Started from anywhere (e.g. `pnpm dev` runs in apps/server): the repo root anchors the default.
    expect(loadEnv(base, '/repo/apps/server', '/repo').clientDist).toBe(
      path.resolve('/repo/apps/client/dist'),
    );
    // No repo root (Docker image): relative to cwd.
    expect(loadEnv(base, '/app', null).clientDist).toBe(path.resolve('/app/apps/client/dist'));
    // An explicit relative CLIENT_DIST stays relative to cwd, not the repo root.
    expect(loadEnv({ ...base, CLIENT_DIST: 'web' }, '/srv', '/repo').clientDist).toBe(
      path.resolve('/srv/web'),
    );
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

describe('.env file', () => {
  const dirs: string[] = [];
  const keys = ['DOTENV_TEST_FILE_ONLY', 'DOTENV_TEST_BOTH', 'DOTENV_TEST_QUOTED'];
  const tmp = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dotenv-test-'));
    dirs.push(d);
    return d;
  };
  afterEach(() => {
    for (const k of keys) delete process.env[k];
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });

  it('loads values into process.env, and real environment variables win', () => {
    const file = path.join(tmp(), '.env');
    fs.writeFileSync(
      file,
      '# comment\nDOTENV_TEST_FILE_ONLY=from-file\nDOTENV_TEST_BOTH=from-file\nDOTENV_TEST_QUOTED="a b"\n',
    );
    process.env.DOTENV_TEST_BOTH = 'from-env';
    expect(loadDotEnvFile(file)).toBe(true);
    expect(process.env.DOTENV_TEST_FILE_ONLY).toBe('from-file');
    expect(process.env.DOTENV_TEST_BOTH).toBe('from-env');
    expect(process.env.DOTENV_TEST_QUOTED).toBe('a b');
  });

  it('a missing file is fine; other read errors are reported', () => {
    expect(loadDotEnvFile(path.join(tmp(), '.env'))).toBe(false);
    expect(() => loadDotEnvFile(tmp())).toThrow(); // a directory, not a file
  });

  it('INVITE_CODE from the file satisfies loadEnv', () => {
    const saved = process.env.INVITE_CODE;
    delete process.env.INVITE_CODE;
    try {
      const file = path.join(tmp(), '.env');
      fs.writeFileSync(file, 'INVITE_CODE=from-file\n');
      loadDotEnvFile(file);
      expect(loadEnv().inviteCode).toBe('from-file');
    } finally {
      if (saved === undefined) delete process.env.INVITE_CODE;
      else process.env.INVITE_CODE = saved;
    }
  });

  it('finds the repo root from the server source and dist folders, else falls back to cwd', () => {
    const root = tmp();
    fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), 'packages: []\n');
    for (const sub of ['apps/server/src', 'apps/server/dist']) {
      fs.mkdirSync(path.join(root, sub), { recursive: true });
      expect(findRepoRoot(path.join(root, sub))).toBe(root);
      expect(dotEnvPath(path.join(root, sub), '/elsewhere')).toBe(path.join(root, '.env'));
    }
    const loose = tmp();
    expect(findRepoRoot(loose)).toBeNull();
    expect(dotEnvPath(loose, '/app')).toBe(path.join('/app', '.env'));
  });
});

describe('ICE_SERVERS (voice chat)', () => {
  it('defaults to the public STUN server', () => {
    expect(loadEnv(base).iceServers).toEqual([{ urls: 'stun:stun.l.google.com:19302' }]);
  });

  it('accepts STUN and TURN entries and an empty list', () => {
    const list = [
      { urls: 'stun:stun.example.com:3478' },
      {
        urls: ['turn:turn.example.com:3478', 'turns:turn.example.com:5349'],
        username: 'u',
        credential: 'p',
      },
    ];
    expect(loadEnv({ ...base, ICE_SERVERS: JSON.stringify(list) }).iceServers).toEqual(list);
    expect(loadEnv({ ...base, ICE_SERVERS: '[]' }).iceServers).toEqual([]);
  });

  it('rejects malformed values', () => {
    for (const bad of [
      'stun:stun.example.com',
      '{"urls":"stun:x"}',
      '[{"urls":"http://x"}]',
      '[{"urls":[]}]',
      '[{"urls":"turn:t.example:3478"}]',
      '[{"urls":"stun:x","username":5}]',
      '[1]',
      JSON.stringify(Array.from({ length: 9 }, () => ({ urls: 'stun:x' }))),
    ]) {
      expect(() => loadEnv({ ...base, ICE_SERVERS: bad }), bad).toThrow(/ICE_SERVERS/);
    }
  });
});
