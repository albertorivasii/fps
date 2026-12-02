// One HTTP server on PORT: static client + GET /healthz + WebSocket on /ws.
// TODO(track A): replace the placeholder socket handling with net/ + room/ (join handshake,
// invite code, tick loop, snapshots). The protocol codec is already wired in.
import http from 'node:http';
import { WebSocketServer } from 'ws';
import type { RawData, WebSocket } from 'ws';
import {
  DEFAULT_CLASS,
  DEFAULT_MAP_ID,
  PROTOCOL_VERSION,
  ProtocolError,
  SETTINGS,
  SNAPSHOT_RATE,
  TICK_RATE,
  WS_PATH,
  decodeClientMessage,
  encodeJson,
  encodePong,
} from '@game/shared';
import { loadEnv } from './env';
import { createStaticHandler } from './static';

const env = loadEnv();
const startedAt = performance.now();
const currentTick = (): number => Math.floor(((performance.now() - startedAt) * TICK_RATE) / 1000);

const serveStatic = createStaticHandler(env.clientDist);

const server = http.createServer((req, res) => {
  const pathname = (req.url ?? '/').split('?')[0];
  if (pathname === '/healthz') {
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end('ok');
    return;
  }
  serveStatic(req, res).catch((err: unknown) => {
    console.error('static error', err);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 });

server.on('upgrade', (req, socket, head) => {
  const pathname = (req.url ?? '/').split('?')[0];
  if (pathname !== WS_PATH) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

const toFrame = (data: RawData, isBinary: boolean): string | Uint8Array => {
  const buf = Array.isArray(data)
    ? Buffer.concat(data)
    : data instanceof ArrayBuffer
      ? Buffer.from(data)
      : data;
  return isBinary ? buf : buf.toString('utf8');
};

let nextPlayerId = 1;

wss.on('connection', (ws: WebSocket) => {
  const playerId = nextPlayerId++ & 0xff;
  ws.on('message', (data, isBinary) => {
    try {
      const msg = decodeClientMessage(toFrame(data, isBinary));
      switch (msg.t) {
        case 'ping':
          ws.send(encodePong(msg.clientTime, currentTick()));
          break;
        case 'join':
          if (msg.protocolVersion !== PROTOCOL_VERSION) {
            ws.send(encodeJson({ t: 'joinRejected', reason: 'version' }));
            ws.close();
            return;
          }
          // Placeholder welcome: no invite check or room yet (track A).
          ws.send(
            encodeJson({
              t: 'welcome',
              playerId,
              tickRate: TICK_RATE,
              snapshotRate: SNAPSHOT_RATE,
              serverTick: currentTick(),
              lobby: {
                phase: 'lobby',
                hostId: playerId,
                players: [{ id: playerId, nickname: msg.nickname, cls: DEFAULT_CLASS }],
                settings: {
                  map: DEFAULT_MAP_ID,
                  scoreLimit: SETTINGS.scoreLimit.default,
                  timeLimitSec: SETTINGS.timeLimitSec.default,
                },
              },
            }),
          );
          break;
        default:
          // Inputs and lobby messages are ignored until the room exists (track A / E).
          break;
      }
    } catch (err) {
      if (err instanceof ProtocolError) {
        ws.close(1002, 'protocol error');
        return;
      }
      throw err;
    }
  });
});

server.listen(env.port, () => {
  console.log(`server listening on :${env.port} (static from ${env.clientDist}, ws on ${WS_PATH})`);
});

const shutdown = () => {
  for (const c of wss.clients) c.terminate();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
