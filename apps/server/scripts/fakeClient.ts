// Headless fake player for load tests: joins, sends random inputs at 60 Hz (3 per packet,
// oldest first) and a Ping each second, and counts what comes back.
import { WebSocket } from 'ws';
import {
  BUTTONS_MASK,
  INPUTS_PER_PACKET,
  INPUT_SEND_RATE,
  PING_INTERVAL_MS,
  PROTOCOL_VERSION,
  decodeServerMessage,
  encodeInput,
  encodeJson,
  encodePing,
} from '@game/shared';
import type { InputCmd, ServerMessage } from '@game/shared';

export interface FakeClientStats {
  nickname: string;
  playerId: number | null;
  rejected: string | null;
  snapshots: number;
  /** Snapshots received after `markWindowStart()`. */
  windowSnapshots: number;
  windowStartMs: number;
  lastTick: number;
  tickGaps: number;
  lastAckedSeq: number;
  inputsSent: number;
  bytesIn: number;
  rttMs: number[];
  closeCode: number | null;
  errors: string[];
}

export interface FakeClient {
  stats: FakeClientStats;
  /** Resolves on Welcome, rejects on JoinRejected or close. */
  joined: Promise<number>;
  markWindowStart(): void;
  close(): void;
}

export function startFakeClient(url: string, nickname: string, inviteCode: string): FakeClient {
  const ws = new WebSocket(url);
  ws.binaryType = 'nodebuffer';
  const stats: FakeClientStats = {
    nickname,
    playerId: null,
    rejected: null,
    snapshots: 0,
    windowSnapshots: 0,
    windowStartMs: performance.now(),
    lastTick: -1,
    tickGaps: 0,
    lastAckedSeq: 0,
    inputsSent: 0,
    bytesIn: 0,
    rttMs: [],
    closeCode: null,
    errors: [],
  };
  const history: InputCmd[] = [];
  let seq = 0;
  let serverTick = 0;
  let inputTimer: ReturnType<typeof setInterval> | undefined;
  let pingTimer: ReturnType<typeof setInterval> | undefined;
  let yaw = Math.random() * Math.PI * 2;
  let resolveJoin!: (id: number) => void;
  let rejectJoin!: (err: Error) => void;
  const joined = new Promise<number>((res, rej) => {
    resolveJoin = res;
    rejectJoin = rej;
  });
  joined.catch(() => {});

  const stopTimers = () => {
    clearInterval(inputTimer);
    clearInterval(pingTimer);
  };

  const sendInput = () => {
    if (ws.readyState !== ws.OPEN) return;
    yaw += (Math.random() - 0.5) * 0.2;
    const c: InputCmd = {
      seq: ++seq,
      renderTick: Math.max(0, serverTick - 6),
      buttons: Math.random() < 0.3 ? Math.floor(Math.random() * BUTTONS_MASK) : 0,
      yaw,
      pitch: (Math.random() - 0.5) * 2,
      moveX: Math.round((Math.random() * 2 - 1) * 127),
      moveZ: Math.round((Math.random() * 2 - 1) * 127),
    };
    history.push(c);
    if (history.length > INPUTS_PER_PACKET) history.shift();
    ws.send(encodeInput(history));
    stats.inputsSent++;
  };

  ws.on('open', () => {
    ws.send(encodeJson({ t: 'join', protocolVersion: PROTOCOL_VERSION, nickname, inviteCode }));
  });

  ws.on('message', (data: Buffer, isBinary) => {
    stats.bytesIn += data.byteLength;
    let msg: ServerMessage;
    try {
      msg = decodeServerMessage(isBinary ? data : data.toString('utf8'));
    } catch (err) {
      stats.errors.push(String(err));
      return;
    }
    switch (msg.t) {
      case 'welcome':
        stats.playerId = msg.playerId;
        serverTick = msg.serverTick;
        inputTimer = setInterval(sendInput, 1000 / INPUT_SEND_RATE);
        pingTimer = setInterval(() => {
          if (ws.readyState === ws.OPEN) ws.send(encodePing(performance.now()));
        }, PING_INTERVAL_MS);
        resolveJoin(msg.playerId);
        break;
      case 'joinRejected':
        stats.rejected = msg.reason;
        rejectJoin(new Error(`join rejected: ${msg.reason}`));
        break;
      case 'snapshot':
        stats.snapshots++;
        stats.windowSnapshots++;
        if (stats.lastTick >= 0 && msg.tick - stats.lastTick !== 2) stats.tickGaps++;
        stats.lastTick = msg.tick;
        serverTick = msg.tick;
        stats.lastAckedSeq = msg.lastProcessedSeq;
        break;
      case 'pong':
        stats.rttMs.push(performance.now() - msg.clientTime);
        break;
      default:
        break;
    }
  });

  ws.on('close', (code) => {
    stats.closeCode = code;
    stopTimers();
    rejectJoin(new Error(`closed before welcome (${code})`));
  });
  ws.on('error', (err) => stats.errors.push(err.message));

  return {
    stats,
    joined,
    markWindowStart() {
      stats.windowSnapshots = 0;
      stats.windowStartMs = performance.now();
    },
    close() {
      stopTimers();
      ws.close();
    },
  };
}

export function snapshotHz(s: FakeClientStats, nowMs = performance.now()): number {
  return s.windowSnapshots / ((nowMs - s.windowStartMs) / 1000);
}
