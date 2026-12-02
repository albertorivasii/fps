// Tiny leveled logger (LOG_LEVEL). Writes one line per call to stdout/stderr.
import type { LogLevel } from '../env';

export interface Logger {
  debug(msg: string, data?: Record<string, unknown>): void;
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
}

const RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export function createLogger(level: LogLevel): Logger {
  const at = (l: LogLevel) => (msg: string, data?: Record<string, unknown>) => {
    if (RANK[l] < RANK[level]) return;
    const line = `${new Date().toISOString()} ${l.toUpperCase().padEnd(5)} ${msg}${
      data ? ' ' + JSON.stringify(data) : ''
    }`;
    if (RANK[l] >= RANK.warn) console.error(line);
    else console.log(line);
  };
  return { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') };
}

/** Discards everything. For tests. */
export const silentLogger: Logger = { debug() {}, info() {}, warn() {}, error() {} };
