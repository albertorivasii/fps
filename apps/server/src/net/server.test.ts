import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  Button,
  MELEE,
  PROTOCOL_VERSION,
  TOTAL_HP,
  decodeServerMessage,
  encodeInput,
  encodeJson,
  encodePing,
  initPhysics,
} from '@game/shared';
import type { ServerMessage } from '@game/shared';
import { snapshotHz, startFakeClient } from '../../scripts/fakeClient';
import { loadEnv } from '../env';
import { silentLogger } from './log';
import { JOIN_FAILURE_LIMIT, MAX_MESSAGE_BYTES } from './rateLimit';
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

  it('rate-limits an IP after JOIN_FAILURE_LIMIT bad codes', async () => {
    await boot();
    for (let i = 0; i < JOIN_FAILURE_LIMIT; i++) {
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
    b.ws.send(new Uint8Array(MAX_MESSAGE_BYTES + 1));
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

  it("measures each player's round trip with WebSocket pings (scoreboard, D87)", async () => {
    await boot({ MIN_PLAYERS_TO_START: '1' });
    const c = startFakeClient(`ws://127.0.0.1:${port}/ws`, 'Pinger', 'letmein');
    const id = await c.joined;
    expect(game!.room.players.get(id)!.pingMs).toBeNull();
    await new Promise((r) => setTimeout(r, 1300));
    const ms = game!.room.players.get(id)!.pingMs;
    expect(ms).not.toBeNull();
    expect(ms!).toBeGreaterThanOrEqual(0);
    expect(ms!).toBeLessThan(500);
    c.close();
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
  it('plays a match over real sockets: start, countdown, spawn, kick', async () => {
    await boot();
    const host = raw();
    const guest = raw();
    await Promise.all([host.opened, guest.opened]);
    host.ws.send(join('letmein', 'Host'));
    await new Promise((r) => setTimeout(r, 50));
    guest.ws.send(join('letmein', 'Guest'));
    await new Promise((r) => setTimeout(r, 50));
    const guestId = (guest.msgs.find((m) => m.t === 'welcome') as { playerId: number }).playerId;
    host.ws.send(encodeJson({ t: 'startMatch' }));
    await new Promise((r) => setTimeout(r, 3300));
    expect(guest.msgs.some((m) => m.t === 'matchStart')).toBe(true);
    const spawns = guest.msgs.filter((m) => m.t === 'event' && m.kind === 'spawn');
    expect(spawns).toHaveLength(2);
    const last = guest.msgs.filter((m) => m.t === 'snapshot').at(-1);
    expect(last?.t === 'snapshot' && last.players.every((p) => p.alive)).toBe(true);
    host.ws.send(encodeJson({ t: 'kick', playerId: guestId }));
    expect(await guest.closed).toBe(4006);
    expect(guest.msgs.at(-1)).toEqual({ t: 'kicked' });
  }, 10_000);

  it('player colors over real sockets: assigned on join, unique, changeable, freed on leave (v7)', async () => {
    await boot();
    const a = raw();
    const b = raw();
    await Promise.all([a.opened, b.opened]);
    a.ws.send(join('letmein', 'Amber'));
    await new Promise((r) => setTimeout(r, 50));
    b.ws.send(join('letmein', 'Bea'));
    await new Promise((r) => setTimeout(r, 50));
    const idOf = (c: typeof a) =>
      (c.msgs.find((m) => m.t === 'welcome') as { playerId: number }).playerId;
    const colors = (c: typeof a) => {
      const last = c.msgs.filter((m) => m.t === 'lobbyState').at(-1);
      return last?.t === 'lobbyState'
        ? Object.fromEntries(last.players.map((p) => [p.id, p.color]))
        : {};
    };
    const aId = idOf(a);
    const bId = idOf(b);
    expect(colors(a)).toEqual({ [aId]: 0, [bId]: 1 });
    // Both ask for 6 at once: one gets it, the other keeps their color.
    a.ws.send(encodeJson({ t: 'selectColor', color: 6 }));
    b.ws.send(encodeJson({ t: 'selectColor', color: 6 }));
    await new Promise((r) => setTimeout(r, 100));
    const both = colors(a);
    expect(Object.values(both).filter((c) => c === 6)).toHaveLength(1);
    expect(new Set(Object.values(both)).size).toBe(2);
    expect(colors(b)).toEqual(both);
    // A taken color is refused; an out-of-palette index too (without disconnecting).
    const holder = both[aId] === 6 ? b : a;
    holder.ws.send(encodeJson({ t: 'selectColor', color: 6 }));
    holder.ws.send(encodeJson({ t: 'selectColor', color: 200 }));
    await new Promise((r) => setTimeout(r, 50));
    expect(colors(a)).toEqual(both);
    expect(holder.ws.readyState).toBe(WebSocket.OPEN);
    // The one holding 6 leaves: a newcomer can take it.
    const leaver = holder === a ? b : a;
    leaver.ws.close();
    await leaver.closed;
    const c = raw();
    await c.opened;
    c.ws.send(join('letmein', 'Cy'));
    await new Promise((r) => setTimeout(r, 50));
    c.ws.send(encodeJson({ t: 'selectColor', color: 6 }));
    await new Promise((r) => setTimeout(r, 50));
    expect(colors(c)[idOf(c)]).toBe(6);
  });

  it('melee over real sockets: a binary input with the Melee bit (V) hits for 100 (D147)', async () => {
    await boot();
    const host = raw();
    const guest = raw();
    await Promise.all([host.opened, guest.opened]);
    host.ws.send(join('letmein', 'Host'));
    await new Promise((r) => setTimeout(r, 50));
    guest.ws.send(join('letmein', 'Guest'));
    await new Promise((r) => setTimeout(r, 50));
    const idOf = (c: typeof host) =>
      (c.msgs.find((m) => m.t === 'welcome') as { playerId: number }).playerId;
    const hostId = idOf(host);
    const guestId = idOf(guest);
    host.ws.send(encodeJson({ t: 'startMatch' }));
    await new Promise((r) => setTimeout(r, 3300));
    // Face each other 1.5 m apart, spawn protection off.
    const a = game!.room.players.get(hostId)!.state;
    const b = game!.room.players.get(guestId)!.state;
    expect(a.alive && b.alive).toBe(true);
    b.pos = { x: a.pos.x, y: a.pos.y, z: a.pos.z - 1.5 };
    b.spawnProtectedUntilTick = 0;
    a.spawnProtectedUntilTick = 0;
    // Let the hitbox history catch up with the move before rewinding to it.
    await new Promise((r) => setTimeout(r, 150));
    const snapTick = () => {
      const last = host.msgs.filter((m) => m.t === 'snapshot').at(-1);
      return last?.t === 'snapshot' ? last.tick : 0;
    };
    let seq = 1_000_000;
    const send = (buttons: number) =>
      host.ws.send(
        encodeInput([
          { seq: seq++, renderTick: snapTick(), buttons, yaw: 0, pitch: 0, moveX: 0, moveZ: 0 },
        ]),
      );
    send(0);
    send(Button.Melee);
    send(0);
    await new Promise((r) => setTimeout(r, 200));
    expect(TOTAL_HP - (b.shield + b.health)).toBe(MELEE.damage);
    const confirm = host.msgs.find((m) => m.t === 'event' && m.kind === 'hitConfirm');
    expect(confirm).toMatchObject({ targetId: guestId, damage: MELEE.damage, headshot: false });
  }, 10_000);

  it('relays voice signals (v7) between joined players, stamping from itself', async () => {
    await boot({ ICE_SERVERS: '[{"urls":"stun:stun.example.com:3478"}]' });
    const a = raw();
    const b = raw();
    await Promise.all([a.opened, b.opened]);
    a.ws.send(join('letmein', 'Ann'));
    await new Promise((r) => setTimeout(r, 50));
    b.ws.send(join('letmein', 'Bob'));
    await new Promise((r) => setTimeout(r, 50));
    const welcome = (c: typeof a) =>
      c.msgs.find((m) => m.t === 'welcome') as Extract<ServerMessage, { t: 'welcome' }>;
    expect(welcome(a).iceServers).toEqual([{ urls: 'stun:stun.example.com:3478' }]);
    const aId = welcome(a).playerId;
    const bId = welcome(b).playerId;
    // A big (but legal, > 4 KB) offer from A to B, with a forged `from`.
    const sdp = 'v=0\r\n' + 'a=x\r\n'.repeat(1500);
    a.ws.send(
      JSON.stringify({
        t: 'voiceSignal',
        to: bId,
        from: 200,
        data: { kind: 'offer', sid: 1, sdp },
      }),
    );
    // To yourself and to a missing player: dropped silently, the socket stays open.
    a.ws.send(encodeJson({ t: 'voiceSignal', to: aId, data: { kind: 'hello' } }));
    a.ws.send(encodeJson({ t: 'voiceSignal', to: 250, data: { kind: 'hello' } }));
    b.ws.send(
      encodeJson({ t: 'voiceSignal', to: aId, data: { kind: 'answer', sid: 1, sdp: 'v=0' } }),
    );
    await new Promise((r) => setTimeout(r, 100));
    const voice = (c: typeof a) => c.msgs.filter((m) => m.t === 'voiceSignal');
    expect(voice(b)).toEqual([
      { t: 'voiceSignal', from: aId, data: { kind: 'offer', sid: 1, sdp } },
    ]);
    expect(voice(a)).toEqual([
      { t: 'voiceSignal', from: bId, data: { kind: 'answer', sid: 1, sdp: 'v=0' } },
    ]);
    expect(game!.room.players.size).toBe(2);
    // A voice frame over the cap is refused.
    a.ws.send(
      JSON.stringify({
        t: 'voiceSignal',
        to: bId,
        data: { kind: 'offer', sid: 2, sdp: 'x'.repeat(MAX_MESSAGE_BYTES) },
      }),
    );
    expect([1002, 1009]).toContain(await a.closed);
    b.ws.close();
  });

  it('closes a socket that sends a voice signal before Join', async () => {
    await boot();
    const c = raw();
    await c.opened;
    c.ws.send(encodeJson({ t: 'voiceSignal', to: 1, data: { kind: 'hello' } }));
    expect(await c.closed).toBe(1008);
  });
});
