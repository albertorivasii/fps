// Environment config. TODO(track A): require and validate INVITE_CODE (refuse to start without it).
import path from 'node:path';

export interface Env {
  port: number;
  clientDist: string;
  inviteCode: string | undefined;
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const port = Number(source.PORT ?? 8080);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid PORT: ${source.PORT}`);
  }
  return {
    port,
    clientDist: source.CLIENT_DIST ?? path.resolve(process.cwd(), 'apps/client/dist'),
    inviteCode: source.INVITE_CODE,
  };
}
