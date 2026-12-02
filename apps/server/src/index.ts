// Server entry: validate the environment, load physics, serve HTTP + WS on one port (doc 05).
import { WS_PATH, initPhysics } from '@game/shared';
import { EnvError, loadEnv } from './env';
import type { Env } from './env';
import { createLogger } from './net/log';
import { createGameServer } from './net/server';

async function main(): Promise<void> {
  let env: Env;
  try {
    env = loadEnv();
  } catch (err) {
    if (err instanceof EnvError) {
      console.error(err.message);
      console.error('Refusing to start. See .env.example.');
      process.exit(1);
    }
    throw err;
  }
  const log = createLogger(env.logLevel);

  await initPhysics();
  const game = createGameServer(env, { log });
  const port = await game.listen();
  log.info(`server listening on ${env.host}:${port}`, {
    clientDist: env.clientDist,
    ws: WS_PATH,
    maxPlayers: env.maxPlayers,
    map: game.room.map.id,
  });
  if (env.devAutoStart) log.warn('DEV_AUTOSTART is on: matches start without the host (dev only)');

  let stopping = false;
  const shutdown = (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info('shutting down', { signal });
    setTimeout(() => process.exit(0), 2000).unref();
    void game.close().then(() => process.exit(0));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  console.error('fatal', err);
  process.exit(1);
});
