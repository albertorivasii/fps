// One HTTP server on PORT: static client, GET /healthz, and the WebSocket on /ws (doc 05).
// Connection lifecycle: connect -> (Join within JOIN_TIMEOUT_MS) -> joined -> close.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import type { RawData, WebSocket } from 'ws';
import {
  ProtocolError,
  SCOREBOARD,
  WS_PATH,
  decodeClientMessage,
  encodeJson,
  encodePong,
} from '@game/shared';
import type { ClientMessage, JoinRejectReason } from '@game/shared';
import type { Env } from '../env';
import { createStaticHandler } from '../static';
import { Room } from '../room/room';
import type { RoomHooks } from '../room/room';
import { Combat, composeHooks } from '../combat';
import type { PlayerConn } from '../room/registry';
import { clientIp } from './clientIp';
import { evaluateJoin } from './handshake';
import { createInviteChecker } from './inviteCode';
import type { Logger } from './log';
import { JoinRateLimiter, MAX_MESSAGE_BYTES, MessageRateLimiter } from './rateLimit';

/** A socket that hasn't sent a valid Join by then is closed. */
export const JOIN_TIMEOUT_MS = 5_000;

/** WebSocket close codes used by the server. */
export const CloseCode = {
  Normal: 1000,
  ProtocolError: 1002,
  PolicyViolation: 1008,
  TooBig: 1009,
  JoinRejected: 4003,
  JoinTimeout: 4004,
  RateLimited: 4005,
} as const;

export interface GameServer {
  readonly http: http.Server;
  readonly room: Room;
  /** Starts listening and the tick loop. Resolves with the bound port (useful with PORT=0). */
  listen(): Promise<number>;
  close(): Promise<void>;
}

export interface GameServerOptions {
  log: Logger;
  hooks?: RoomHooks;
}

const toFrame = (data: RawData, isBinary: boolean): string | Uint8Array => {
  const buf = Array.isArray(data)
    ? Buffer.concat(data)
    : data instanceof ArrayBuffer
      ? Buffer.from(data)
      : data;
  return isBinary ? buf : buf.toString('utf8');
};

export function createGameServer(env: Env, { log, hooks }: GameServerOptions): GameServer {
  // Track D: hits, kills, drops, regen. Kills are reported to the match (scoring, respawns).
  const combat = new Combat({ onKill: (r, k) => r.match.recordKill(k) });
  const room = new Room({
    maxPlayers: env.maxPlayers,
    minPlayersToStart: env.minPlayersToStart,
    settings: {
      map: env.defaultMap,
      scoreLimit: env.defaultScoreLimit,
      timeLimitSec: env.defaultTimeLimitSec,
    },
    snapshotRate: env.snapshotRate,
    autoStart: env.devAutoStart,
    iceServers: env.iceServers,
    log,
    hooks: hooks ? composeHooks(combat.hooks, hooks) : combat.hooks,
    combat,
  });
  const joinLimiter = new JoinRateLimiter();
  const checkInvite = createInviteChecker(env.inviteCode);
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
      log.error('static error', { err: String(err) });
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });

  server.on('upgrade', (req, socket, head) => {
    const pathname = (req.url ?? '/').split('?')[0];
    if (pathname !== WS_PATH) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, clientIp(req, env.trustProxy)));
  });

  const pruneTimer = setInterval(() => joinLimiter.prune(), 60_000);
  pruneTimer.unref();

  function onConnection(ws: WebSocket, ip: string): void {
    let playerId: number | null = null;
    const rate = new MessageRateLimiter();
    const conn: PlayerConn = {
      send: (data) => {
        if (ws.readyState === ws.OPEN) ws.send(data);
      },
      close: (code, reason) => ws.close(code, reason),
      get bufferedAmount() {
        return ws.bufferedAmount;
      },
    };

    const reject = (reason: JoinRejectReason) => {
      ws.send(encodeJson({ t: 'joinRejected', reason }));
      ws.close(reason === 'rate_limited' ? CloseCode.RateLimited : CloseCode.JoinRejected, reason);
    };

    // Server-side RTT for the scoreboard (D87): WebSocket control-frame pings. The browser
    // answers these itself, so they don't touch the client's message handling.
    let pingSentAt: number | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;
    ws.on('pong', () => {
      if (pingSentAt === null || playerId === null) return;
      room.setPing(playerId, performance.now() - pingSentAt);
      pingSentAt = null;
    });

    const joinTimer = setTimeout(() => {
      if (playerId === null) ws.close(CloseCode.JoinTimeout, 'join timeout');
    }, JOIN_TIMEOUT_MS);

    ws.on('message', (data, isBinary) => {
      // Frames can still arrive after we started closing (e.g. after a JoinRejected).
      if (ws.readyState !== ws.OPEN) return;
      if (!rate.hit()) {
        log.warn('message rate exceeded; disconnecting', { ip, playerId });
        ws.close(CloseCode.PolicyViolation, 'rate limit');
        return;
      }
      let msg: ClientMessage;
      try {
        msg = decodeClientMessage(toFrame(data, isBinary));
      } catch (err) {
        if (err instanceof ProtocolError) {
          log.debug('protocol error', { ip, playerId, err: err.message });
          ws.close(CloseCode.ProtocolError, 'protocol error');
          return;
        }
        throw err;
      }

      if (playerId === null) {
        // Doc 04: Join must come first; anything else disconnects.
        if (msg.t !== 'join') {
          ws.close(CloseCode.PolicyViolation, 'join first');
          return;
        }
        const decision = evaluateJoin(msg, {
          ip,
          limiter: joinLimiter,
          checkInvite,
          playerCount: room.players.size,
          maxPlayers: env.maxPlayers,
          takenNicknames: room.players.nicknames(),
        });
        if (!decision.ok) {
          log.info('join rejected', {
            ip,
            reason: decision.reason,
            banned: decision.banned ?? false,
          });
          reject(decision.reason);
          return;
        }
        const player = room.addPlayer(conn, decision.nickname);
        if (!player) {
          reject('full');
          return;
        }
        playerId = player.id;
        clearTimeout(joinTimer);
        pingTimer = setInterval(() => {
          if (ws.readyState !== ws.OPEN || pingSentAt !== null) return;
          pingSentAt = performance.now();
          ws.ping();
        }, SCOREBOARD.pingIntervalSec * 1000);
        return;
      }

      room.touch(playerId);
      switch (msg.t) {
        case 'ping':
          conn.send(encodePong(msg.clientTime, room.serverTick));
          break;
        case 'input':
          room.onInput(playerId, msg.inputs);
          break;
        default:
          room.onJson(playerId, msg);
      }
    });

    ws.on('close', () => {
      clearTimeout(joinTimer);
      if (pingTimer) clearInterval(pingTimer);
      if (playerId !== null) room.removePlayer(playerId, CloseCode.Normal, 'disconnected');
    });
    ws.on('error', (err) => log.debug('socket error', { ip, playerId, err: err.message }));
  }

  return {
    http: server,
    room,
    listen: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(env.port, env.host, () => {
          server.off('error', reject);
          room.start();
          resolve((server.address() as AddressInfo).port);
        });
      }),
    close: () =>
      new Promise((resolve) => {
        clearInterval(pruneTimer);
        room.stop();
        for (const c of wss.clients) c.terminate();
        wss.close();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
