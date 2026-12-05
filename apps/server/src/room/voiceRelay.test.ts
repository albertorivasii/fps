import { beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_ICE_SERVERS, VOICE, initPhysics } from '@game/shared';
import type { VoiceSignalMsg } from '@game/shared';
import { Room } from './room';
import type { RoomOptions } from './room';
import { FakeConn } from './testing';
import { TokenBucket, VoiceRelay } from './voiceRelay';

beforeAll(() => initPhysics());

const opts = (over: Partial<RoomOptions> = {}): RoomOptions => ({
  maxPlayers: 6,
  minPlayersToStart: 2,
  settings: { map: 'desert-outpost', scoreLimit: 20, timeLimitSec: 600 },
  snapshotRate: 30,
  ...over,
});

const hello = (to: number): VoiceSignalMsg => ({ t: 'voiceSignal', to, data: { kind: 'hello' } });

describe('TokenBucket', () => {
  it('allows a burst, then refills at the rate', () => {
    let t = 0;
    const b = new TokenBucket(3, 2, () => t);
    expect([b.take(), b.take(), b.take(), b.take()]).toEqual([true, true, true, false]);
    t = 499;
    expect(b.take()).toBe(false);
    t = 500;
    expect(b.take()).toBe(true);
    t = 100_000;
    expect([b.take(), b.take(), b.take(), b.take()]).toEqual([true, true, true, false]);
  });
});

describe('VoiceRelay', () => {
  it('drops signals to yourself and to missing players; rate-limits per sender', () => {
    const t = 0;
    const delivered: unknown[] = [];
    const relay = new VoiceRelay(
      {
        now: () => t,
        deliver: (to, m) => {
          if (to !== 2) return false;
          delivered.push(m);
          return true;
        },
      },
      2,
      1,
    );
    expect(relay.relay(1, hello(1))).toBe('self');
    expect(relay.relay(1, hello(3))).toBe('no_target');
    expect(relay.relay(1, hello(2))).toBe('sent');
    expect(relay.relay(1, hello(2))).toBe('rate_limited');
    // Another sender has its own bucket.
    expect(relay.relay(3, hello(2))).toBe('sent');
    relay.forget(1);
    expect(relay.relay(1, hello(2))).toBe('sent');
    expect(delivered).toEqual([
      { t: 'voiceSignal', from: 1, data: { kind: 'hello' } },
      { t: 'voiceSignal', from: 3, data: { kind: 'hello' } },
      { t: 'voiceSignal', from: 1, data: { kind: 'hello' } },
    ]);
  });
});

describe('Room voice signaling', () => {
  it('sends ICE servers in Welcome (default: the public STUN)', () => {
    const room = new Room(opts());
    const c = new FakeConn();
    room.addPlayer(c, 'Ann');
    expect(c.of('welcome')[0]!.iceServers).toEqual(DEFAULT_ICE_SERVERS);
    const custom = new Room(
      opts({ iceServers: [{ urls: 'turn:t.example:3478', username: 'u', credential: 'p' }] }),
    );
    const d = new FakeConn();
    custom.addPlayer(d, 'Bob');
    expect(d.of('welcome')[0]!.iceServers).toEqual([
      { urls: 'turn:t.example:3478', username: 'u', credential: 'p' },
    ]);
  });

  it('relays to the target only, with the server-stamped sender id', () => {
    let now = 0;
    const room = new Room(opts({ now: () => now }));
    const [ca, cb, cc] = [new FakeConn(), new FakeConn(), new FakeConn()];
    const a = room.addPlayer(ca, 'Ann')!;
    const b = room.addPlayer(cb, 'Bob')!;
    room.addPlayer(cc, 'Cid');
    for (const c of [ca, cb, cc]) c.clear();
    const offer = { kind: 'offer', sid: 5, sdp: 'v=0' } as const;
    room.onJson(a.id, { t: 'voiceSignal', to: b.id, data: offer });
    expect(cb.of('voiceSignal')).toEqual([{ t: 'voiceSignal', from: a.id, data: offer }]);
    expect(ca.of('voiceSignal')).toEqual([]);
    expect(cc.of('voiceSignal')).toEqual([]);

    // Flooding: only the rest of the burst gets through, then it refills over time.
    cb.clear();
    for (let i = 0; i < VOICE.signalBurst * 2; i++) room.onJson(a.id, hello(b.id));
    expect(cb.of('voiceSignal').length).toBe(VOICE.signalBurst - 1);
    now += 1000;
    cb.clear();
    for (let i = 0; i < VOICE.signalBurst; i++) room.onJson(a.id, hello(b.id));
    expect(cb.of('voiceSignal').length).toBe(VOICE.signalsPerSec);

    // After B leaves, signals to B go nowhere.
    room.removePlayer(b.id);
    now += 10_000;
    cc.clear();
    room.onJson(a.id, hello(b.id));
    expect(cc.of('voiceSignal')).toEqual([]);
    expect(ca.of('voiceSignal')).toEqual([]);
  });
});
