// Reads and validates the environment (doc 05). The server refuses to start on any problem,
// most importantly a missing INVITE_CODE (D7).
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_ICE_SERVERS,
  MATCH_MAP_IDS,
  MAX_PLAYERS,
  MIN_PLAYERS_TO_START,
  SETTINGS,
  SNAPSHOT_RATE,
  TICK_RATE,
  VOICE,
  maps,
} from '@game/shared';
import type { IceServerConfig } from '@game/shared';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export const LOG_LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];

/**
 * How to find a client's IP for join rate limiting.
 * - `auto` (default): use the right-most `X-Forwarded-For` hop only when the socket peer is a
 *   loopback or private address (a reverse proxy on the same host or Docker network).
 * - `true`: always use the right-most `X-Forwarded-For` hop when present.
 * - `false`: always use the socket peer address.
 */
export type TrustProxy = 'auto' | 'true' | 'false';

export interface Env {
  inviteCode: string;
  host: string;
  port: number;
  clientDist: string;
  maxPlayers: number;
  minPlayersToStart: number;
  defaultMap: string;
  defaultScoreLimit: number;
  defaultTimeLimitSec: number;
  /** Fixed by packages/shared: the client predicts with the same rate. */
  tickRate: number;
  /** Must divide tickRate. */
  snapshotRate: number;
  logLevel: LogLevel;
  trustProxy: TrustProxy;
  /**
   * Dev only: start a match automatically whenever the lobby has MIN_PLAYERS_TO_START players
   * (no host click needed). With MIN_PLAYERS_TO_START=1 a lone client spawns 3 s after joining.
   */
  devAutoStart: boolean;
  /** Voice chat ICE servers sent to clients in Welcome (ICE_SERVERS, default: a public STUN). */
  iceServers: IceServerConfig[];
}

const ICE_URL = /^(stun|stuns|turn|turns):[^\s]+$/;

/**
 * Parses ICE_SERVERS: a JSON array of RTCIceServer-shaped objects, e.g.
 * `[{"urls":"stun:stun.l.google.com:19302"},{"urls":"turn:turn.example.com:3478","username":"u","credential":"p"}]`.
 * TURN entries need a username and credential. `[]` = no STUN/TURN (LAN-only host candidates).
 * Returns the list, or a problem string.
 */
export function parseIceServers(raw: string): IceServerConfig[] | string {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return 'ICE_SERVERS must be a JSON array of {urls, username?, credential?}';
  }
  if (!Array.isArray(v))
    return 'ICE_SERVERS must be a JSON array of {urls, username?, credential?}';
  if (v.length > VOICE.maxIceServers)
    return `ICE_SERVERS may list at most ${VOICE.maxIceServers} servers`;
  const out: IceServerConfig[] = [];
  for (const [i, e] of v.entries()) {
    if (typeof e !== 'object' || e === null || Array.isArray(e))
      return `ICE_SERVERS[${i}] must be an object`;
    const o = e as Record<string, unknown>;
    const urls = typeof o.urls === 'string' ? [o.urls] : o.urls;
    if (
      !Array.isArray(urls) ||
      urls.length === 0 ||
      !urls.every((u) => typeof u === 'string' && ICE_URL.test(u))
    ) {
      return `ICE_SERVERS[${i}].urls must be one or more stun:/stuns:/turn:/turns: URLs`;
    }
    for (const k of ['username', 'credential'] as const) {
      if (o[k] !== undefined && typeof o[k] !== 'string')
        return `ICE_SERVERS[${i}].${k} must be a string`;
    }
    const isTurn = (urls as string[]).some((u) => u.startsWith('turn'));
    if (isTurn && (typeof o.username !== 'string' || typeof o.credential !== 'string'))
      return `ICE_SERVERS[${i}] is a TURN server and needs a username and credential`;
    const entry: IceServerConfig = { urls: o.urls as string | string[] };
    if (typeof o.username === 'string') entry.username = o.username;
    if (typeof o.credential === 'string') entry.credential = o.credential;
    out.push(entry);
  }
  return out;
}

/**
 * The repo root: the nearest directory at or above `from` that holds pnpm-workspace.yaml, or null.
 * `pnpm dev` runs the server from apps/server and `pnpm start` from the root, so cwd won't do.
 */
export function findRepoRoot(from: string): string | null {
  let dir = path.resolve(from);
  for (;;) {
    if (fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/**
 * Loads `file` (KEY=value lines) into process.env with Node's built-in loader. Variables already set
 * in the real environment win over the file. A missing file is fine (returns false); any other read
 * problem throws.
 */
export function loadDotEnvFile(
  file: string,
  load: (file: string) => void = (f) => process.loadEnvFile(f),
): boolean {
  try {
    load(file);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

/**
 * The .env the server reads outside Docker: `<repo root>/.env`, found from the server's own file
 * (src/ in dev, dist/ when built), else `<cwd>/.env` (e.g. the Docker image, which has no workspace).
 */
export function dotEnvPath(entryDir: string, cwd = process.cwd()): string {
  return path.join(findRepoRoot(entryDir) ?? cwd, '.env');
}

export class EnvError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid environment:\n  - ${problems.join('\n  - ')}`);
    this.name = 'EnvError';
  }
}

/** Throws EnvError listing every problem at once. */
/**
 * `repoRoot` (from findRepoRoot) anchors the default CLIENT_DIST, so the built client is found whatever
 * directory the server starts from; without it the default is relative to `cwd` (the Docker image).
 * An explicit relative CLIENT_DIST is always relative to `cwd`.
 */
export function loadEnv(
  source: NodeJS.ProcessEnv = process.env,
  cwd = process.cwd(),
  repoRoot: string | null = null,
): Env {
  const problems: string[] = [];
  const str = (key: string): string | undefined => {
    const v = source[key]?.trim();
    return v === undefined || v === '' ? undefined : v;
  };
  const int = (key: string, def: number, min: number, max: number, step = 1): number => {
    const raw = str(key);
    if (raw === undefined) return def;
    const n = Number(raw);
    if (!/^-?\d+$/.test(raw) || !Number.isSafeInteger(n) || n < min || n > max) {
      problems.push(`${key} must be an integer in ${min}..${max} (got "${raw}")`);
      return def;
    }
    if ((n - min) % step !== 0) {
      problems.push(`${key} must be ${min} plus a multiple of ${step} (got ${n})`);
      return def;
    }
    return n;
  };

  const inviteCode = str('INVITE_CODE');
  if (inviteCode === undefined) {
    problems.push('INVITE_CODE is required (set it in .env). The server will not start without it');
  } else if (inviteCode.length > 128) {
    problems.push('INVITE_CODE must be at most 128 characters');
  }

  const port = int('PORT', 8080, 0, 65535);
  const host = str('HOST') ?? '0.0.0.0';
  const clientDistRaw = str('CLIENT_DIST');
  const clientDist =
    clientDistRaw !== undefined
      ? path.resolve(cwd, clientDistRaw)
      : path.resolve(repoRoot ?? cwd, 'apps/client/dist');

  const maxPlayers = int('MAX_PLAYERS', MAX_PLAYERS, 1, MAX_PLAYERS);
  const minPlayersToStart = int('MIN_PLAYERS_TO_START', MIN_PLAYERS_TO_START, 1, MAX_PLAYERS);
  if (minPlayersToStart > maxPlayers) {
    problems.push(
      `MIN_PLAYERS_TO_START (${minPlayersToStart}) is above MAX_PLAYERS (${maxPlayers})`,
    );
  }

  const knownMaps = new Set<string>([...MATCH_MAP_IDS, ...Object.keys(maps)]);
  const defaultMap = str('DEFAULT_MAP') ?? MATCH_MAP_IDS[0];
  if (!knownMaps.has(defaultMap)) {
    problems.push(`DEFAULT_MAP must be one of ${[...knownMaps].join(', ')} (got "${defaultMap}")`);
  }

  const sl = SETTINGS.scoreLimit;
  const tl = SETTINGS.timeLimitSec;
  const defaultScoreLimit = int('DEFAULT_SCORE_LIMIT', sl.default, sl.min, sl.max, sl.step);
  const defaultTimeLimitSec = int('DEFAULT_TIME_LIMIT_SEC', tl.default, tl.min, tl.max, tl.step);

  // The tick rate is compiled into packages/shared (TICK_DT, timers in ticks) and the client
  // predicts with it, so the server can't change it at runtime.
  const tickRate = int('TICK_RATE', TICK_RATE, 1, 1000);
  if (tickRate !== TICK_RATE) {
    problems.push(
      `TICK_RATE must be ${TICK_RATE} (it is fixed in packages/shared/src/config/net.ts)`,
    );
  }
  const snapshotRate = int('SNAPSHOT_RATE', SNAPSHOT_RATE, 1, TICK_RATE);
  if (TICK_RATE % snapshotRate !== 0) {
    problems.push(`SNAPSHOT_RATE must divide ${TICK_RATE} evenly (got ${snapshotRate})`);
  }

  const logLevel = (str('LOG_LEVEL')?.toLowerCase() ?? 'info') as LogLevel;
  if (!LOG_LEVELS.includes(logLevel)) {
    problems.push(`LOG_LEVEL must be one of ${LOG_LEVELS.join(' | ')} (got "${logLevel}")`);
  }

  const trustProxy = (str('TRUST_PROXY')?.toLowerCase() ?? 'auto') as TrustProxy;
  if (!['auto', 'true', 'false'].includes(trustProxy)) {
    problems.push(`TRUST_PROXY must be auto | true | false (got "${trustProxy}")`);
  }

  const autoRaw = str('DEV_AUTOSTART')?.toLowerCase() ?? '0';
  if (!['0', '1', 'true', 'false'].includes(autoRaw)) {
    problems.push(`DEV_AUTOSTART must be 0 | 1 (got "${autoRaw}")`);
  }
  const devAutoStart = autoRaw === '1' || autoRaw === 'true';

  const iceRaw = str('ICE_SERVERS');
  let iceServers: IceServerConfig[] = DEFAULT_ICE_SERVERS.map((e) => ({ ...e }));
  if (iceRaw !== undefined) {
    const parsed = parseIceServers(iceRaw);
    if (typeof parsed === 'string') problems.push(parsed);
    else iceServers = parsed;
  }

  if (problems.length > 0) throw new EnvError(problems);
  return {
    inviteCode: inviteCode!,
    host,
    port,
    clientDist,
    maxPlayers,
    minPlayersToStart,
    defaultMap,
    defaultScoreLimit,
    defaultTimeLimitSec,
    tickRate,
    snapshotRate,
    logLevel,
    trustProxy,
    devAutoStart,
    iceServers,
  };
}
