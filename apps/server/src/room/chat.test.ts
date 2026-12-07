import { beforeAll, describe, expect, it } from 'vitest';
import { CHAT, initPhysics } from '@game/shared';
import { ChatLimiter, prepareChat } from './chat';
import { Room } from './room';
import type { RoomOptions } from './room';
import { FakeConn } from './testing';

beforeAll(() => initPhysics());

describe('ChatLimiter', () => {
  it('allows CHAT.burst messages per window per player, then frees up as old ones age out', () => {
    const l = new ChatLimiter();
    for (let i = 0; i < CHAT.burst; i++) expect(l.allow(1, i * 10)).toBe(true);
    expect(l.allow(1, 100)).toBe(false);
    expect(l.allow(2, 100)).toBe(true); // per player
    expect(l.allow(1, CHAT.windowMs - 1)).toBe(false);
    expect(l.allow(1, CHAT.windowMs)).toBe(true); // the first one (t=0) left the window
    expect(l.allow(1, CHAT.windowMs + 1)).toBe(false);
    l.forget(1);
    expect(l.allow(1, CHAT.windowMs + 2)).toBe(true);
  });
});

describe('prepareChat', () => {
  it('sanitises, stamps from, and drops empty text without using the budget', () => {
    const l = new ChatLimiter(1, 1000);
    expect(prepareChat(l, 3, '  \n\t ', 0)).toBeNull();
    expect(prepareChat(l, 3, ' hi\nthere ', 0)).toEqual({ t: 'chat', from: 3, text: 'hi there' });
    expect(prepareChat(l, 3, 'again', 1)).toBeNull(); // over the limit
  });
});

describe('Room chat relay (v8)', () => {
  let nowMs = 1000;
  const opts: RoomOptions = {
    maxPlayers: 6,
    minPlayersToStart: 2,
    settings: { map: 'desert-outpost', scoreLimit: 20, timeLimitSec: 600 },
    snapshotRate: 30,
    now: () => nowMs,
  };

  const setup = () => {
    const room = new Room(opts);
    const a = new FakeConn();
    const b = new FakeConn();
    const pa = room.addPlayer(a, 'Ace')!;
    const pb = room.addPlayer(b, 'Bo')!;
    a.clear();
    b.clear();
    return { room, a, b, pa, pb };
  };

  it('relays a sanitised line to everyone, sender included, with a server-stamped from', () => {
    const { room, a, b, pa } = setup();
    room.onJson(pa.id, { t: 'chat', text: `  gg\u0007 ${'x'.repeat(300)}` });
    const want = { t: 'chat', from: pa.id, text: `gg ${'x'.repeat(CHAT.maxChars - 3)}` };
    expect(a.of('chat')).toEqual([want]);
    expect(b.of('chat')).toEqual([want]);
  });

  it('drops empty and rate-limited lines silently, without disconnecting', () => {
    const { room, a, b, pa, pb } = setup();
    room.onJson(pa.id, { t: 'chat', text: '   ' });
    for (let i = 0; i < CHAT.burst + 3; i++) room.onJson(pa.id, { t: 'chat', text: `m${i}` });
    expect(b.of('chat').map((m) => m.text)).toEqual(
      Array.from({ length: CHAT.burst }, (_, i) => `m${i}`),
    );
    expect(a.closed).toBeNull();
    // Another player has their own budget; after the window the first may talk again.
    room.onJson(pb.id, { t: 'chat', text: 'me too' });
    nowMs += CHAT.windowMs;
    room.onJson(pa.id, { t: 'chat', text: 'later' });
    expect(b.of('chat').slice(-2)).toEqual([
      { t: 'chat', from: pb.id, text: 'me too' },
      { t: 'chat', from: pa.id, text: 'later' },
    ]);
  });

  it('works outside the lobby too (during a match)', () => {
    const { room, b, pa, pb } = setup();
    room.onJson(pa.id, { t: 'startMatch' });
    expect(room.phase).not.toBe('lobby');
    room.onJson(pb.id, { t: 'chat', text: 'glhf' });
    expect(b.of('chat')).toEqual([{ t: 'chat', from: pb.id, text: 'glhf' }]);
  });
});
