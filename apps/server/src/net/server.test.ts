import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  PROTOCOL_VERSION,
  decodeServerMessage,
  encodeJson,
  encodePing,
  initPhysics,
} from '@game/shared';
import type { ServerMessage } from '@game/shared';
import { snapshotHz, startFakeClient } from '../../scripts/fakeClient';
import { loadEnv } from '../env';
import { silentLogger } from './log';
import { createGameServer } from './server';
import type { GameServer } from './server';

let game: GameServer | null = null;
let port = 0;

async function boot(extra: Record<string, string> = {}) {
  const env = loadEnv({
    INVITE_CODE: 'letmein',
    PORT: '0',
    HOST: '127.0.0.1',
    CLIENT_DIST: '/nonexistent',
    ...extra,
  });
  game = createGameServer(env, { log: silentLogger });
  port = await game.listen();
}

afterEach(async () => {
  await game?.close();
  game = null;
});

beforeAll(() => initPhysics());

/** Opens a raw socket and collects decoded messages until it closes. */
function raw() {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const msgs: ServerMessage[] = [];
  ws.on('message', (d: Buffer, bin) =>
    msgs.push(decodeServerMessage(bin ? d : d.toString('utf8'))),
  );
  const opened = new Promise<void>((r) => ws.on('open', () => r()));
  const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
  return { ws, msgs, opened, closed };
}

const join = (inviteCode: string, nickname = 'Ace', protocolVersion = PROTOCOL_VERSION) =>
  encodeJson({ t: 'join', protocolVersion, nickname, inviteCode });

describe('game server', () => {
  it('serves /healthz', async () => {
    await boot();
    const res = await fetch(`http://127.0.0.1:${port}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('ok');
  });

  it('rejects a wrong invite code and closes', async () => {
    await boot();
    const c = raw();
    await c.opened;
    c.ws.send(join('wrong'));
    expect(await c.closed).toBe(4003);
    expect(c.msgs).toEqual([{ t: 'joinRejected', reason: 'bad_code' }]);
  });

  it('rate-limits an IP after 5 bad codes', async () => {
    await boot();
    for (let i = 0; i < 5; i++) {
      const c = raw();
      await c.opened;
      c.ws.send(join('wrong'));
      await c.closed;
    }
    const c = raw();
    await c.opened;
    c.ws.send(join('letmein'));
    await c.closed;
    expect(c.msgs).toEqual([{ t: 'joinRejected', reason: 'rate_limited' }]);
  });

  it('disconnects a socket whose first message is not Join', async () => {
    await boot();
    const c = raw();
    await c.opened;
    c.ws.send(encodePing(1));
    expect(await c.closed).toBe(1008);
    expect(c.msgs).toEqual([]);
  });

  it('closes on malformed frames and oversized messages', async () => {
    await boot();
    const a = raw();
    await a.opened;
    a.ws.send('{"t":');
    expect(await a.closed).toBe(1002);
    const b = raw();
    await b.opened;
    b.ws.send(new Uint8Array(5000));
    expect(await b.closed).toBe(1009);
  });

  it('rejects when full', async () => {
    await boot({ MAX_PLAYERS: '1', MIN_PLAYERS_TO_START: '1' });
    const first = startFakeClient(`ws://127.0.0.1:${port}/ws`, 'One', 'letmein');
    await first.joined;
    const c = raw();
    await c.opened;
    c.ws.send(join('letmein', 'Two'));
    await c.closed;
    expect(c.msgs).toEqual([{ t: 'joinRejected', reason: 'full' }]);
    first.close();
  });

  it('6 fake clients each receive ~30 Hz snapshots and get their inputs acked', async () => {
    await boot();
    const url = `ws://127.0.0.1:${port}/ws`;
    const fakes = Array.from({ length: 6 }, (_, i) => startFakeClient(url, `bot${i}`, 'letmein'));
    const ids = await Promise.all(fakes.map((f) => f.joined));
    expect(new Set(ids).size).toBe(6);
    await new Promise((r) => setTimeout(r, 200));
    for (const f of fakes) f.markWindowStart();
    await new Promise((r) => setTimeout(r, 1000));
    for (const f of fakes) {
      expect(snapshotHz(f.stats)).toBeGreaterThan(25);
      expect(snapshotHz(f.stats)).toBeLessThan(35);
      expect(f.stats.errors).toEqual([]);
      expect(f.stats.lastAckedSeq).toBeGreaterThan(30);
    }
    expect(game!.room.players.size).toBe(6);
    for (const f of fakes) f.close();
    await new Promise((r) => setTimeout(r, 100));
    expect(game!.room.players.size).toBe(0);
  });
});
