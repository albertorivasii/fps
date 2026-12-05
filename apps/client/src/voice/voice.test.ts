import { describe, expect, it } from 'vitest';
import { DEFAULT_ICE_SERVERS, VOICE } from '@game/shared';
import type { IceServerConfig, PlayerId, ServerJsonMessage, VoiceSignalData } from '@game/shared';
import { DEFAULT_BINDINGS } from '../input/bindings';
import { buildVoiceView, initialState } from '../ui/model';
import { DEFAULT_VOICE_SETTINGS, sanitizeVoiceSettings } from './settings';
import type { VoiceSettings } from './settings';
import { startVoice } from './index';
import type {
  IceCandidateLike,
  MicCapture,
  PeerLike,
  RemoteAudio,
  SessionDescriptionLike,
  TrackLike,
  TransceiverLike,
  VoiceDeps,
  VoiceUiState,
} from './types';
import { VoiceManager } from './voiceManager';

// ------------------------------------------------------------------------------------------------
// Fakes: an RTCPeerConnection that records calls, a mic, and remote audio with a settable level.
// ------------------------------------------------------------------------------------------------

class FakeTrack implements TrackLike {
  enabled = true;
  stopped = false;
  stop() {
    this.stopped = true;
  }
}

class FakeTransceiver implements TransceiverLike {
  direction: string;
  tracks: (TrackLike | null)[] = [];
  readonly sender = {
    replaceTrack: async (t: TrackLike | null) => {
      this.tracks.push(t);
    },
  };
  constructor(direction: string) {
    this.direction = direction;
  }
}

let sdpCounter = 0;
class FakePeer implements PeerLike {
  connectionState = 'new';
  remoteDescription: SessionDescriptionLike | null = null;
  localDescription: SessionDescriptionLike | null = null;
  onicecandidate: PeerLike['onicecandidate'] = null;
  ontrack: PeerLike['ontrack'] = null;
  onconnectionstatechange: PeerLike['onconnectionstatechange'] = null;
  transceivers: FakeTransceiver[] = [];
  addedIce: IceCandidateLike[] = [];
  closed = false;
  constructor(readonly iceServers: IceServerConfig[]) {}
  addTransceiver(_kind: 'audio', init: { direction: 'sendrecv' }) {
    const t = new FakeTransceiver(init.direction);
    this.transceivers.push(t);
    return t;
  }
  getTransceivers() {
    return this.transceivers;
  }
  async createOffer() {
    return { type: 'offer' as const, sdp: `offer-${++sdpCounter}` };
  }
  async createAnswer() {
    return { type: 'answer' as const, sdp: `answer-${++sdpCounter}` };
  }
  async setLocalDescription(d: SessionDescriptionLike) {
    this.localDescription = d;
  }
  async setRemoteDescription(d: SessionDescriptionLike) {
    this.remoteDescription = d;
    // Like a browser: an offer creates a (recvonly) transceiver on the answering side.
    if (d.type === 'offer' && this.transceivers.length === 0)
      this.transceivers.push(new FakeTransceiver('recvonly'));
  }
  async addIceCandidate(c: IceCandidateLike) {
    this.addedIce.push(c);
  }
  close() {
    this.closed = true;
  }
  /** Test helpers. */
  gather(candidate: string) {
    this.onicecandidate?.({ candidate: { candidate, sdpMid: '0', sdpMLineIndex: 0 } });
  }
  setState(s: string) {
    this.connectionState = s;
    this.onconnectionstatechange?.();
  }
}

class FakeAudio implements RemoteAudio {
  volume = 1;
  lvl = 0;
  disposed = false;
  setVolume(v: number) {
    this.volume = v;
  }
  level() {
    return this.lvl;
  }
  dispose() {
    this.disposed = true;
  }
}

interface Rig {
  deps: VoiceDeps;
  peers: FakePeer[];
  audios: FakeAudio[];
  mics: { track: FakeTrack; lvl: number; stopped: boolean }[];
  micRequests: string[];
  denyMic: boolean;
  timers: { fn: () => void; ms: number; cancelled: boolean }[];
  clock: { t: number };
  runTimers(): void;
}

function rig(): Rig {
  const r: Rig = {
    peers: [],
    audios: [],
    mics: [],
    micRequests: [],
    denyMic: false,
    timers: [],
    clock: { t: 0 },
    deps: null as unknown as VoiceDeps,
    runTimers() {
      const due = r.timers.filter((t) => !t.cancelled);
      r.timers = [];
      for (const t of due) t.fn();
    },
  };
  r.deps = {
    createPeer: (ice) => {
      const p = new FakePeer(ice);
      r.peers.push(p);
      return p;
    },
    getMic: async (deviceId) => {
      r.micRequests.push(deviceId);
      if (r.denyMic) throw Object.assign(new Error('denied'), { name: 'NotAllowedError' });
      const m = { track: new FakeTrack(), lvl: 0, stopped: false };
      r.mics.push(m);
      const cap: MicCapture = {
        track: m.track,
        level: () => m.lvl,
        stop: () => {
          m.stopped = true;
          m.track.stop();
        },
      };
      return cap;
    },
    playRemote: () => {
      const a = new FakeAudio();
      r.audios.push(a);
      return a;
    },
    now: () => r.clock.t,
    schedule: (fn, ms) => {
      const t = { fn, ms, cancelled: false };
      r.timers.push(t);
      return () => {
        t.cancelled = true;
      };
    },
  };
  return r;
}

const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

interface Sent {
  from: PlayerId;
  to: PlayerId;
  data: VoiceSignalData;
}

/** N managers wired through a fake relay (like the server: stamps `from`). */
function mesh(ids: PlayerId[], settings: Partial<VoiceSettings> = {}) {
  const sent: Sent[] = [];
  const rigs = new Map<PlayerId, Rig>();
  const vms = new Map<PlayerId, VoiceManager>();
  const states = new Map<PlayerId, VoiceUiState[]>();
  let deliver = true;
  for (const id of ids) {
    const r = rig();
    rigs.set(id, r);
    states.set(id, []);
    vms.set(
      id,
      new VoiceManager({
        deps: r.deps,
        settings: { ...DEFAULT_VOICE_SETTINGS, ...settings },
        send: (to, data) => {
          sent.push({ from: id, to, data });
          if (deliver) queueMicrotask(() => vms.get(to)?.onSignal(id, data));
        },
        onState: (s) => states.get(id)!.push(s),
      }),
    );
  }
  return {
    sent,
    rigs,
    vms,
    states,
    vm: (id: PlayerId) => vms.get(id)!,
    rig: (id: PlayerId) => rigs.get(id)!,
    pause(on: boolean) {
      deliver = !on;
    },
    /** Welcome + LobbyState for everyone. */
    join(iceServers?: IceServerConfig[]) {
      for (const [id, vm] of vms) {
        vm.setSelf(id, iceServers);
        vm.setPlayers(ids);
      }
    },
  };
}

// ------------------------------------------------------------------------------------------------

describe('voice settings', () => {
  it('defaults: on, push-to-talk, full volume, default mic; PTT bound to T (V is melee)', () => {
    expect(DEFAULT_VOICE_SETTINGS).toEqual({
      enabled: true,
      mode: 'ptt',
      volume: 1,
      micDeviceId: '',
    });
    expect(DEFAULT_BINDINGS.pushToTalk).toEqual(['KeyT']);
    expect(DEFAULT_BINDINGS.melee).toContain('KeyV');
  });

  it('repairs bad values field by field', () => {
    expect(sanitizeVoiceSettings(null)).toEqual(DEFAULT_VOICE_SETTINGS);
    expect(
      sanitizeVoiceSettings({ enabled: false, mode: 'loud', volume: 7, micDeviceId: 3 }),
    ).toEqual({ enabled: false, mode: 'ptt', volume: 1, micDeviceId: '' });
    expect(sanitizeVoiceSettings({ mode: 'open', volume: -1, micDeviceId: 'abc' })).toEqual({
      enabled: true,
      mode: 'open',
      volume: 0,
      micDeviceId: 'abc',
    });
  });
});

describe('VoiceManager signaling', () => {
  it('the lower id offers, the higher answers; ICE flows both ways with the right sid', async () => {
    const m = mesh([3, 5], {});
    m.join([{ urls: 'stun:s.example:3478' }]);
    await flush();
    const offer = m.sent.find((s) => s.data.kind === 'offer')!;
    expect(offer).toMatchObject({ from: 3, to: 5 });
    expect(m.sent.filter((s) => s.data.kind === 'offer')).toHaveLength(1);
    const answer = m.sent.find((s) => s.data.kind === 'answer')!;
    expect(answer).toMatchObject({ from: 5, to: 3 });
    const sid = (offer.data as { sid: number }).sid;
    expect((answer.data as { sid: number }).sid).toBe(sid);

    const [pa] = m.rig(3).peers;
    const [pb] = m.rig(5).peers;
    expect(pa!.iceServers).toEqual([{ urls: 'stun:s.example:3478' }]);
    expect(pa!.transceivers[0]!.direction).toBe('sendrecv');
    expect(pb!.transceivers[0]!.direction).toBe('sendrecv');
    expect(pb!.remoteDescription).toEqual({
      type: 'offer',
      sdp: (offer.data as { sdp: string }).sdp,
    });
    expect(pa!.remoteDescription?.type).toBe('answer');

    pa!.gather('cand-a');
    pb!.gather('cand-b');
    await flush();
    expect(pb!.addedIce.map((c) => c.candidate)).toEqual(['cand-a']);
    expect(pa!.addedIce.map((c) => c.candidate)).toEqual(['cand-b']);
    expect(
      m.sent
        .filter((s) => s.data.kind === 'ice')
        .every((s) => (s.data as { sid: number }).sid === sid),
    ).toBe(true);
    expect(m.vm(3).peerIds).toEqual([5]);
    expect(m.vm(5).peerIds).toEqual([3]);
  });

  it('uses the default STUN server when Welcome has none', async () => {
    const m = mesh([1, 2]);
    m.join();
    await flush();
    expect(m.rig(1).peers[0]!.iceServers).toEqual(DEFAULT_ICE_SERVERS);
  });

  it('queues remote ICE that arrives before the description, and drops stale sids', async () => {
    const r = rig();
    const sent: Sent[] = [];
    const vm = new VoiceManager({
      deps: r.deps,
      send: (to, data) => sent.push({ from: 9, to, data }),
    });
    vm.setSelf(9);
    vm.setPlayers([2, 9]);
    // Stale ICE (no connection yet) is ignored.
    vm.onSignal(2, { kind: 'ice', sid: 1, candidate: 'x', sdpMid: null, sdpMLineIndex: null });
    vm.onSignal(2, { kind: 'offer', sid: 42, sdp: 'remote-offer' });
    // Arrives while setRemoteDescription is still pending.
    vm.onSignal(2, { kind: 'ice', sid: 42, candidate: 'early', sdpMid: '0', sdpMLineIndex: 0 });
    vm.onSignal(2, { kind: 'ice', sid: 41, candidate: 'stale', sdpMid: '0', sdpMLineIndex: 0 });
    await flush();
    const pc = r.peers[0]!;
    expect(pc.addedIce.map((c) => c.candidate)).toEqual(['early']);
    expect(sent.map((s) => s.data.kind)).toEqual(['answer']);
    // An answer is never accepted by the answering side, and offers from a higher id are ignored.
    vm.onSignal(2, { kind: 'answer', sid: 42, sdp: 'nope' });
    vm.onSignal(12, { kind: 'offer', sid: 1, sdp: 'x' });
    await flush();
    expect(r.peers).toHaveLength(1);
  });

  it('holds local ICE until the offer is sent', async () => {
    const r = rig();
    const sent: VoiceSignalData[] = [];
    const vm = new VoiceManager({ deps: r.deps, send: (_to, d) => sent.push(d) });
    vm.setSelf(1);
    vm.setPlayers([1, 2]);
    r.peers[0]!.gather('very-early');
    await flush();
    expect(sent.map((d) => d.kind)).toEqual(['offer', 'ice']);
  });

  it('a new offer replaces the old connection (re-offer after hello)', async () => {
    const m = mesh([1, 2]);
    m.join();
    await flush();
    const first = m.rig(2).peers[0]!;
    m.vm(1).onSignal(2, { kind: 'hello' });
    await flush();
    expect(first.closed).toBe(true);
    expect(m.rig(2).peers).toHaveLength(2);
    expect(m.rig(1).peers[0]!.closed).toBe(true);
    expect(m.vm(1).peerIds).toEqual([2]);
    expect(m.rig(1).peers[1]!.remoteDescription?.type).toBe('answer');
  });

  it('connects a 6-player mesh: 5 peers each, one offer per pair', async () => {
    const ids = [1, 2, 3, 4, 5, 6];
    const m = mesh(ids);
    m.join();
    await flush();
    for (const id of ids) expect(m.vm(id).peerIds).toEqual(ids.filter((x) => x !== id));
    expect(m.sent.filter((s) => s.data.kind === 'offer')).toHaveLength(15);
    for (const s of m.sent.filter((x) => x.data.kind === 'offer'))
      expect(s.from).toBeLessThan(s.to);
  });

  it('tears down a peer when the player leaves', async () => {
    const m = mesh([1, 2, 3]);
    m.join();
    await flush();
    const [toTwo, toThree] = m.rig(1).peers; // 1 offered to 2, then to 3
    m.vm(1).setPlayers([1, 3]);
    expect(m.vm(1).peerIds).toEqual([3]);
    expect(toTwo!.closed).toBe(true);
    expect(toThree!.closed).toBe(false);
  });

  it('turning voice off says bye and closes everything; turning it on again reconnects', async () => {
    const m = mesh([1, 2]);
    m.join();
    await flush();
    m.vm(2).applySettings({ ...DEFAULT_VOICE_SETTINGS, enabled: false });
    await flush();
    expect(m.sent.some((s) => s.from === 2 && s.data.kind === 'bye')).toBe(true);
    expect(m.vm(2).peerIds).toEqual([]);
    expect(m.vm(1).peerIds).toEqual([]);
    // While off, offers are ignored.
    m.vm(1).onSignal(2, { kind: 'hello' });
    await flush();
    expect(m.vm(2).peerIds).toEqual([]);
    // Back on: the higher id says hello, the lower id offers.
    m.sent.length = 0;
    m.vm(2).applySettings({ ...DEFAULT_VOICE_SETTINGS });
    await flush();
    expect(m.sent.map((s) => `${s.from}>${s.to}:${s.data.kind}`)).toEqual([
      '2>1:hello',
      '1>2:offer',
      '2>1:answer',
    ]);
    expect(m.vm(2).peerIds).toEqual([1]);
  });

  it('a failed connection is retried a bounded number of times', async () => {
    const m = mesh([1, 2]);
    m.join();
    await flush();
    for (let i = 0; i < VOICE.maxRetries + 2; i++) {
      const live = m.rig(1).peers.at(-1)!;
      live.setState('failed');
      live.setState('failed'); // a second event doesn't schedule twice
      m.rig(1).runTimers();
      await flush();
    }
    expect(m.rig(1).peers).toHaveLength(1 + VOICE.maxRetries);
    // The answering side asks for a new offer instead of offering.
    m.sent.length = 0;
    m.rig(2).peers.at(-1)!.setState('failed');
    m.rig(2).runTimers();
    await flush();
    expect(m.sent[0]).toMatchObject({ from: 2, to: 1, data: { kind: 'hello' } });
  });
});

describe('VoiceManager microphone', () => {
  it('push-to-talk: no mic at join; first press asks; the track is live only while held', async () => {
    const m = mesh([1, 2]);
    m.join();
    await flush();
    expect(m.rig(1).micRequests).toEqual([]);
    m.vm(1).setPtt(true);
    await flush();
    expect(m.rig(1).micRequests).toEqual(['']);
    const mic = m.rig(1).mics[0]!;
    expect(mic.track.enabled).toBe(true);
    expect(m.vm(1).state).toMatchObject({ transmitting: true, selfTalking: true, mic: 'ready' });
    // The track went to the existing connection without renegotiating.
    expect(m.rig(1).peers[0]!.transceivers[0]!.tracks).toEqual([mic.track]);
    m.vm(1).setPtt(false);
    expect(mic.track.enabled).toBe(false);
    expect(m.vm(1).state.transmitting).toBe(false);
    // Later presses reuse it.
    m.vm(1).setPtt(true);
    await flush();
    expect(m.rig(1).micRequests).toHaveLength(1);
    // A peer that connects later gets the track at once (answer side too).
    m.vm(1).setPlayers([1, 2, 0]);
    m.vm(1).onSignal(0, { kind: 'offer', sid: 5, sdp: 'o' });
    await flush();
    const late = m.rig(1).peers.at(-1)!;
    expect(late.transceivers[0]!.direction).toBe('sendrecv');
    expect(late.transceivers[0]!.tracks).toEqual([mic.track]);
  });

  it('open mic asks for the mic when voice is on and transmits only real sound as talking', async () => {
    const m = mesh([1, 2], { mode: 'open' });
    m.join();
    await flush();
    expect(m.rig(1).micRequests).toEqual(['']);
    const mic = m.rig(1).mics[0]!;
    expect(mic.track.enabled).toBe(true);
    expect(m.vm(1).state).toMatchObject({ transmitting: true, selfTalking: false });
    mic.lvl = 0.2;
    expect(m.vm(1).poll().selfTalking).toBe(true);
    mic.lvl = 0;
    m.rig(1).clock.t += VOICE.speakingHoldMs + 1;
    expect(m.vm(1).poll().selfTalking).toBe(false);
  });

  it('a denied mic still lets you listen, and is retried on the next press', async () => {
    const m = mesh([1, 2]);
    m.rig(2).denyMic = true;
    m.join();
    await flush();
    m.vm(2).setPtt(true);
    await flush();
    expect(m.vm(2).state).toMatchObject({ mic: 'denied', transmitting: false });
    expect(m.vm(2).peerIds).toEqual([1]);
    m.vm(2).setPtt(false);
    m.rig(2).denyMic = false;
    m.vm(2).setPtt(true);
    await flush();
    expect(m.vm(2).state).toMatchObject({ mic: 'ready', transmitting: true });
  });

  it('switching device re-acquires; turning voice off releases the mic', async () => {
    const m = mesh([1, 2]);
    m.join();
    m.vm(1).setPtt(true);
    await flush();
    m.vm(1).applySettings({ ...DEFAULT_VOICE_SETTINGS, micDeviceId: 'usb' });
    await flush();
    expect(m.rig(1).micRequests).toEqual(['', 'usb']);
    expect(m.rig(1).mics[0]!.stopped).toBe(true);
    m.vm(1).applySettings({ ...DEFAULT_VOICE_SETTINGS, micDeviceId: 'usb', enabled: false });
    expect(m.rig(1).mics[1]!.stopped).toBe(true);
    expect(m.vm(1).state).toMatchObject({ enabled: false, mic: 'off', transmitting: false });
    // Push-to-talk does nothing while voice is off.
    m.vm(1).setPtt(false);
    m.vm(1).setPtt(true);
    await flush();
    expect(m.rig(1).micRequests).toHaveLength(2);
  });
});

describe('VoiceManager playback', () => {
  it('reports who is talking, applies volume, and mutes per player', async () => {
    const m = mesh([1, 2, 3]);
    m.join();
    await flush();
    const r = m.rig(1);
    // Player 1 offered to 2, then to 3, so its peers are in that order. Remote tracks arrive.
    expect(r.peers).toHaveLength(2);
    const byId = new Map<number, FakeAudio>();
    for (const [id, pc] of [
      [2, r.peers[0]!],
      [3, r.peers[1]!],
    ] as const) {
      pc.ontrack?.({ track: new FakeTrack() });
      byId.set(id, r.audios.at(-1)!);
    }
    byId.get(3)!.lvl = 0.5;
    expect(m.vm(1).poll().talking).toEqual([3]);
    m.vm(1).applySettings({ ...DEFAULT_VOICE_SETTINGS, volume: 0.4 });
    expect(byId.get(2)!.volume).toBe(0.4);
    m.vm(1).toggleMuted(3);
    expect(byId.get(3)!.volume).toBe(0);
    expect(m.vm(1).state).toMatchObject({ talking: [], muted: [3] });
    m.vm(1).toggleMuted(3);
    expect(byId.get(3)!.volume).toBe(0.4);
    // Talking holds briefly after the level drops, then clears.
    byId.get(3)!.lvl = 0;
    r.clock.t += VOICE.speakingHoldMs - 1;
    expect(m.vm(1).poll().talking).toEqual([3]);
    r.clock.t += 2;
    expect(m.vm(1).poll().talking).toEqual([]);
    // Leaving disposes their audio.
    m.vm(1).setPlayers([1, 2]);
    expect(byId.get(3)!.disposed).toBe(true);
  });

  it('dispose closes every connection and stops the mic', async () => {
    const m = mesh([1, 2, 3]);
    m.join();
    m.vm(1).setPtt(true);
    await flush();
    m.vm(1).dispose();
    expect(m.rig(1).peers.every((p) => p.closed)).toBe(true);
    expect(m.rig(1).mics[0]!.stopped).toBe(true);
    m.vm(1).setPtt(true);
    expect(m.vm(1).transmitting).toBe(false);
  });
});

describe('startVoice (net + push-to-talk key wiring)', () => {
  class FakeTarget {
    private ls = new Map<string, Set<(e: Event) => void>>();
    addEventListener(type: string, fn: (e: Event) => void) {
      if (!this.ls.has(type)) this.ls.set(type, new Set());
      this.ls.get(type)!.add(fn);
    }
    removeEventListener(type: string, fn: (e: Event) => void) {
      this.ls.get(type)?.delete(fn);
    }
    fire(type: string, e: Record<string, unknown>) {
      for (const fn of this.ls.get(type) ?? []) fn(e as unknown as Event);
    }
    get count() {
      return [...this.ls.values()].reduce((n, s) => n + s.size, 0);
    }
  }

  it('routes Welcome / LobbyState / voiceSignal and drives PTT from the bound key', async () => {
    const r = rig();
    const target = new FakeTarget();
    const sent: unknown[] = [];
    let listener: { json?(m: ServerJsonMessage): void; closed?(): void } = {};
    const states: VoiceUiState[] = [];
    const settings = {
      voice: { ...DEFAULT_VOICE_SETTINGS },
      input: { bindings: { ...DEFAULT_BINDINGS } },
    };
    const handle = startVoice({
      net: {
        send: (m) => sent.push(m),
        listen: (l) => {
          listener = l;
          return () => {
            listener = {};
          };
        },
      },
      settings,
      onState: (s) => states.push(s),
      deps: r.deps,
      target: target as unknown as Window,
    });
    const lobby = {
      phase: 'lobby' as const,
      hostId: 1,
      players: [
        { id: 1, nickname: 'A', cls: 'ar' as const, color: 0 },
        { id: 2, nickname: 'B', cls: 'ar' as const, color: 1 },
      ],
      settings: { map: 'desert-outpost', scoreLimit: 20, timeLimitSec: 600 },
    };
    listener.json?.({
      t: 'welcome',
      playerId: 1,
      tickRate: 60,
      snapshotRate: 30,
      serverTick: 0,
      lobby,
      iceServers: [{ urls: 'stun:x.example:1' }],
    });
    await flush();
    expect(sent[0]).toMatchObject({ t: 'voiceSignal', to: 2, data: { kind: 'offer' } });
    expect(r.peers[0]!.iceServers).toEqual([{ urls: 'stun:x.example:1' }]);
    const sid = (sent[0] as { data: { sid: number } }).data.sid;
    listener.json?.({ t: 'voiceSignal', from: 2, data: { kind: 'answer', sid, sdp: 'a' } });
    await flush();
    expect(r.peers[0]!.remoteDescription).toEqual({ type: 'answer', sdp: 'a' });

    // Typing in a text field is not push-to-talk; T elsewhere is.
    target.fire('keydown', { code: 'KeyT', repeat: false, target: { tagName: 'INPUT' } });
    await flush();
    expect(r.micRequests).toEqual([]);
    target.fire('keydown', { code: 'KeyT', repeat: false, target: { tagName: 'BODY' } });
    await flush();
    expect(handle.state.transmitting).toBe(true);
    target.fire('keyup', { code: 'KeyT' });
    expect(handle.state.transmitting).toBe(false);
    // Rebinding to Mouse 4 (button 3).
    handle.applySettings({
      ...settings,
      input: { bindings: { ...DEFAULT_BINDINGS, pushToTalk: ['Mouse3'] } },
    });
    target.fire('keydown', { code: 'KeyT', repeat: false, target: null });
    expect(handle.state.transmitting).toBe(false);
    target.fire('mousedown', { button: 3, target: null });
    expect(handle.state.transmitting).toBe(true);
    target.fire('blur', {});
    expect(handle.state.transmitting).toBe(false);
    expect(states.length).toBeGreaterThan(0);

    // The socket closing tears everything down.
    listener.closed?.();
    expect(r.peers[0]!.closed).toBe(true);
    expect(target.count).toBe(0);
  });
});

describe('voice UI view', () => {
  it('shows talkers in a match, the mic line, and the mute list', () => {
    const s = initialState();
    s.connection = 'joined';
    s.me = 1;
    s.phase = 'playing';
    s.players = [
      { id: 1, nickname: 'Me', cls: 'ar', color: 0 },
      { id: 2, nickname: 'Bo', cls: 'smg', color: 1 },
      { id: 3, nickname: 'Cy', cls: 'sniper', color: 2 },
    ];
    s.voice = {
      enabled: true,
      transmitting: true,
      selfTalking: true,
      talking: [3],
      muted: [2],
      mic: 'ready',
    };
    const v = buildVoiceView(s, 'game');
    expect(v.box).toEqual({ visible: true, self: 'Talking', selfLive: true, talkers: ['Cy'] });
    expect(v.others).toEqual([
      { id: 2, nickname: 'Bo', talking: false, muted: true },
      { id: 3, nickname: 'Cy', talking: true, muted: false },
    ]);
    s.voice = { ...s.voice, transmitting: false, selfTalking: false, talking: [], mic: 'denied' };
    expect(buildVoiceView(s, 'lobby').box).toEqual({
      visible: true,
      self: 'Mic blocked: listening only',
      selfLive: false,
      talkers: [],
    });
    s.voice = { ...s.voice, mic: 'off' };
    expect(buildVoiceView(s, 'lobby').box.visible).toBe(false);
    s.voice = { ...s.voice, enabled: false, mic: 'denied' };
    expect(buildVoiceView(s, 'lobby').box.visible).toBe(false);
  });
});
