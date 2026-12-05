// Voice chat: one WebRTC audio connection per other player (a mesh; at most 5 peers with 6 players).
// The game server only relays signaling (protocol v7 voiceSignal); audio flows peer to peer.
//
// Rules:
// - The lower player id always makes the offer (no glare). The higher id answers. A higher id that
//   turns voice on sends `hello` to lower ids so they offer again; turning voice off sends `bye`.
// - Every connection attempt has a `sid` chosen by the offerer; signals with another sid are stale.
// - The offerer creates one sendrecv audio transceiver; the answerer flips its transceiver to
//   sendrecv. The mic track is attached later with replaceTrack, so getting the mic never needs a
//   renegotiation. Until then each side only listens.
// - The mic is requested on the first push-to-talk press (or when open mic is on), never at load.
//   `track.enabled` is true only while transmitting. A denied mic still lets you listen.
import { DEFAULT_ICE_SERVERS, VOICE } from '@game/shared';
import type { IceServerConfig, PlayerId, VoiceSignalData } from '@game/shared';
import { DEFAULT_VOICE_SETTINGS } from './settings';
import type { VoiceSettings } from './settings';
import type {
  IceCandidateLike,
  MicCapture,
  MicStatus,
  PeerLike,
  RemoteAudio,
  TransceiverLike,
  VoiceDeps,
  VoiceUiState,
} from './types';

interface Peer {
  id: PlayerId;
  pc: PeerLike;
  sid: number;
  offerer: boolean;
  transceiver: TransceiverLike | null;
  /** Remote candidates that arrived before the remote description. */
  pendingIce: IceCandidateLike[];
  /** Local candidates gathered before our offer/answer went out. */
  outIce: IceCandidateLike[] | null;
  audio: RemoteAudio | null;
  lastLoudAt: number;
}

export interface VoiceManagerOptions {
  deps: VoiceDeps;
  send(to: PlayerId, data: VoiceSignalData): void;
  settings?: VoiceSettings;
  /** Called whenever the UI-visible state changes. */
  onState?(s: VoiceUiState): void;
}

const isDenied = (err: unknown) =>
  typeof err === 'object' &&
  err !== null &&
  ['NotAllowedError', 'SecurityError'].includes((err as { name?: string }).name ?? '');

export class VoiceManager {
  private me: PlayerId | null = null;
  private iceServers: IceServerConfig[] = DEFAULT_ICE_SERVERS.map((e) => ({ ...e }));
  private settings: VoiceSettings;
  private players = new Set<PlayerId>();
  private readonly peers = new Map<PlayerId, Peer>();
  private readonly retries = new Map<PlayerId, number>();
  private readonly retryTimers = new Map<PlayerId, () => void>();
  private readonly mutedIds = new Set<PlayerId>();
  private mic: MicCapture | null = null;
  private micStatus: MicStatus = 'off';
  /** Bumped whenever the mic is (re)requested or dropped, so a late getUserMedia is discarded. */
  private micGen = 0;
  private pttDown = false;
  private selfLoudAt = -Infinity;
  private nextSid = Math.floor(Math.random() * 0x7fffffff);
  private lastState = '';
  private disposed = false;

  constructor(private readonly opts: VoiceManagerOptions) {
    this.settings = { ...(opts.settings ?? DEFAULT_VOICE_SETTINGS) };
  }

  // -------------------------------------------------------------------------------------------
  // Inputs
  // -------------------------------------------------------------------------------------------

  /** After Welcome: our id and the server's ICE servers. */
  setSelf(id: PlayerId, iceServers?: IceServerConfig[]): void {
    this.me = id;
    if (iceServers) this.iceServers = iceServers.map((e) => ({ ...e }));
    if (this.on && this.settings.mode === 'open') void this.ensureMic();
  }

  /** The room's player ids (from LobbyState); may include our own. */
  setPlayers(ids: readonly PlayerId[]): void {
    const next = new Set(ids.filter((id) => id !== this.me));
    for (const id of this.players) if (!next.has(id)) this.dropPeer(id, true);
    const added = [...next].filter((id) => !this.players.has(id));
    this.players = next;
    // A newcomer is told about everyone at once: the lower id of each pair offers.
    if (this.on) for (const id of added) if (this.me !== null && this.me < id) this.offer(id);
  }

  applySettings(next: VoiceSettings): void {
    const prev = this.settings;
    this.settings = { ...next };
    if (prev.enabled !== next.enabled) {
      if (next.enabled) this.goOnline();
      else this.goOffline();
    }
    if (this.on) {
      const wantsMic = next.mode === 'open' || this.mic !== null || this.micStatus === 'pending';
      if (prev.micDeviceId !== next.micDeviceId && (this.mic || this.micStatus === 'pending'))
        void this.ensureMic(true);
      else if (wantsMic) void this.ensureMic();
    }
    this.applyVolumes();
    this.updateTrack();
    this.emit();
  }

  /** Push-to-talk key down/up. The first press asks for the microphone. */
  setPtt(down: boolean): void {
    if (this.pttDown === down) return;
    this.pttDown = down;
    if (down && this.on && (this.micStatus === 'off' || this.micStatus === 'denied'))
      void this.ensureMic();
    this.updateTrack();
    this.emit();
  }

  setMuted(id: PlayerId, muted: boolean): void {
    if (muted) this.mutedIds.add(id);
    else this.mutedIds.delete(id);
    this.applyVolumes();
    this.emit();
  }

  toggleMuted(id: PlayerId): void {
    this.setMuted(id, !this.mutedIds.has(id));
  }

  /** A relayed signal from another player. */
  onSignal(from: PlayerId, data: VoiceSignalData): void {
    if (this.disposed || this.me === null || from === this.me) return;
    switch (data.kind) {
      case 'hello':
        // They (a higher id) just turned voice on: offer afresh.
        if (this.on && this.me < from && this.players.has(from)) this.offer(from);
        return;
      case 'bye':
        this.dropPeer(from, false);
        return;
      case 'offer':
        if (this.on && from < this.me && this.players.has(from))
          void this.answer(from, data.sid, data.sdp);
        return;
      case 'answer': {
        const p = this.peers.get(from);
        if (!p || !p.offerer || p.sid !== data.sid) return;
        void this.applyRemote(p, { type: 'answer', sdp: data.sdp });
        return;
      }
      case 'ice': {
        const p = this.peers.get(from);
        if (!p || p.sid !== data.sid) return;
        const c = {
          candidate: data.candidate,
          sdpMid: data.sdpMid,
          sdpMLineIndex: data.sdpMLineIndex,
        };
        if (p.pc.remoteDescription) p.pc.addIceCandidate(c).catch(() => {});
        else p.pendingIce.push(c);
        return;
      }
    }
  }

  /** Call every VOICE.levelPollMs: updates who is talking and emits on change. */
  poll(): VoiceUiState {
    const now = this.opts.deps.now();
    for (const p of this.peers.values()) {
      if (p.audio && p.audio.level() > VOICE.speakingLevel) p.lastLoudAt = now;
    }
    if (this.mic && this.transmitting && this.mic.level() > VOICE.speakingLevel)
      this.selfLoudAt = now;
    return this.emit();
  }

  // -------------------------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------------------------

  get state(): VoiceUiState {
    const now = this.opts.deps.now();
    const recent = (t: number) => now - t < VOICE.speakingHoldMs;
    const talking = [...this.peers.values()]
      .filter((p) => p.audio && !this.mutedIds.has(p.id) && recent(p.lastLoudAt))
      .map((p) => p.id)
      .sort((a, b) => a - b);
    const tx = this.transmitting;
    return {
      enabled: this.settings.enabled,
      transmitting: tx,
      selfTalking: tx && (this.settings.mode === 'ptt' || recent(this.selfLoudAt)),
      talking,
      muted: [...this.mutedIds].sort((a, b) => a - b),
      mic: this.micStatus,
    };
  }

  /** Ids we currently hold a peer connection with (tests, debugging). */
  get peerIds(): PlayerId[] {
    return [...this.peers.keys()].sort((a, b) => a - b);
  }

  get transmitting(): boolean {
    return (
      this.on &&
      this.mic !== null &&
      (this.settings.mode === 'open' || this.pttDown) &&
      !this.disposed
    );
  }

  dispose(): void {
    if (this.disposed) return;
    for (const id of [...this.peers.keys()]) this.dropPeer(id, false);
    for (const cancel of this.retryTimers.values()) cancel();
    this.retryTimers.clear();
    this.releaseMic();
    this.disposed = true;
  }

  // -------------------------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------------------------

  private get on(): boolean {
    return this.settings.enabled && this.me !== null && !this.disposed;
  }

  private emit(): VoiceUiState {
    const s = this.state;
    const key = JSON.stringify(s);
    if (key !== this.lastState) {
      this.lastState = key;
      this.opts.onState?.(s);
    }
    return s;
  }

  private goOnline(): void {
    if (this.me === null || this.disposed) return;
    for (const id of this.players) {
      if (this.me < id) this.offer(id);
      else this.opts.send(id, { kind: 'hello' });
    }
    if (this.settings.mode === 'open') void this.ensureMic();
  }

  private goOffline(): void {
    for (const id of [...this.peers.keys()]) this.opts.send(id, { kind: 'bye' });
    for (const id of [...this.peers.keys()]) this.dropPeer(id, false);
    this.releaseMic();
  }

  private newPeer(id: PlayerId, sid: number, offerer: boolean): Peer {
    this.dropPeer(id, false, true);
    const pc = this.opts.deps.createPeer(this.iceServers);
    const p: Peer = {
      id,
      pc,
      sid,
      offerer,
      transceiver: null,
      pendingIce: [],
      outIce: [],
      audio: null,
      lastLoudAt: -Infinity,
    };
    pc.onicecandidate = (ev) => {
      if (this.peers.get(id) !== p || !ev.candidate) return;
      const c = {
        candidate: ev.candidate.candidate,
        sdpMid: ev.candidate.sdpMid ?? null,
        sdpMLineIndex: ev.candidate.sdpMLineIndex ?? null,
      };
      if (p.outIce) p.outIce.push(c);
      else this.opts.send(id, { kind: 'ice', sid: p.sid, ...c });
    };
    pc.ontrack = (ev) => {
      if (this.peers.get(id) !== p) return;
      p.audio?.dispose();
      p.audio = this.opts.deps.playRemote(ev.track);
      this.applyVolumes();
    };
    pc.onconnectionstatechange = () => {
      if (this.peers.get(id) !== p) return;
      if (pc.connectionState === 'connected') this.retries.delete(id);
      else if (pc.connectionState === 'failed') this.scheduleRetry(id);
    };
    this.peers.set(id, p);
    return p;
  }

  private offer(id: PlayerId): void {
    const sid = (this.nextSid = (this.nextSid + 1) >>> 0);
    const p = this.newPeer(id, sid, true);
    p.transceiver = p.pc.addTransceiver('audio', { direction: 'sendrecv' });
    this.attachMic(p);
    void (async () => {
      try {
        const desc = await p.pc.createOffer();
        if (this.peers.get(id) !== p) return;
        await p.pc.setLocalDescription(desc);
        if (this.peers.get(id) !== p) return;
        this.opts.send(id, { kind: 'offer', sid, sdp: desc.sdp });
        this.flushOutIce(p);
      } catch (err) {
        console.warn('[voice] offer failed', err);
        if (this.peers.get(id) === p) this.scheduleRetry(id);
      }
    })();
  }

  private async answer(id: PlayerId, sid: number, sdp: string): Promise<void> {
    const p = this.newPeer(id, sid, false);
    try {
      await p.pc.setRemoteDescription({ type: 'offer', sdp });
      if (this.peers.get(id) !== p) return;
      this.flushPendingIce(p);
      p.transceiver = p.pc.getTransceivers()[0] ?? null;
      if (p.transceiver) p.transceiver.direction = 'sendrecv';
      this.attachMic(p);
      const desc = await p.pc.createAnswer();
      if (this.peers.get(id) !== p) return;
      await p.pc.setLocalDescription(desc);
      if (this.peers.get(id) !== p) return;
      this.opts.send(id, { kind: 'answer', sid, sdp: desc.sdp });
      this.flushOutIce(p);
    } catch (err) {
      console.warn('[voice] answer failed', err);
      if (this.peers.get(id) === p) this.scheduleRetry(id);
    }
  }

  private async applyRemote(
    p: Peer,
    desc: { type: 'offer' | 'answer'; sdp: string },
  ): Promise<void> {
    try {
      await p.pc.setRemoteDescription(desc);
      if (this.peers.get(p.id) === p) this.flushPendingIce(p);
    } catch (err) {
      console.warn('[voice] remote description failed', err);
    }
  }

  private flushPendingIce(p: Peer): void {
    for (const c of p.pendingIce.splice(0)) p.pc.addIceCandidate(c).catch(() => {});
  }

  private flushOutIce(p: Peer): void {
    const out = p.outIce ?? [];
    p.outIce = null;
    for (const c of out) this.opts.send(p.id, { kind: 'ice', sid: p.sid, ...c });
  }

  /** Closes the connection. `left` = the player is gone (forget retries and mute too). */
  private dropPeer(id: PlayerId, left: boolean, keepRetry = false): void {
    const p = this.peers.get(id);
    if (p) {
      this.peers.delete(id);
      p.pc.onicecandidate = null;
      p.pc.ontrack = null;
      p.pc.onconnectionstatechange = null;
      try {
        p.pc.close();
      } catch {
        // Already closed.
      }
      p.audio?.dispose();
    }
    if (!keepRetry) {
      this.retryTimers.get(id)?.();
      this.retryTimers.delete(id);
    }
    if (left) {
      this.retries.delete(id);
      this.mutedIds.delete(id);
    }
    this.emit();
  }

  /** A connection failed: the offerer re-offers, the answerer asks for a new offer (bounded). */
  private scheduleRetry(id: PlayerId): void {
    if (this.retryTimers.has(id)) return;
    const n = this.retries.get(id) ?? 0;
    if (n >= VOICE.maxRetries) return;
    this.retries.set(id, n + 1);
    const cancel = this.opts.deps.schedule(() => {
      this.retryTimers.delete(id);
      if (!this.on || !this.players.has(id) || this.me === null) return;
      if (this.me < id) this.offer(id);
      else this.opts.send(id, { kind: 'hello' });
    }, VOICE.retryDelayMs);
    this.retryTimers.set(id, cancel);
  }

  private attachMic(p: Peer): void {
    if (this.mic && p.transceiver)
      p.transceiver.sender.replaceTrack(this.mic.track).catch(() => {});
  }

  /** Gets the mic (once), or again with `restart` (device changed). */
  private async ensureMic(restart = false): Promise<void> {
    if (!this.on) return;
    if (!restart && (this.mic || this.micStatus === 'pending')) return;
    const gen = ++this.micGen;
    this.micStatus = 'pending';
    this.emit();
    let mic: MicCapture;
    try {
      mic = await this.opts.deps.getMic(this.settings.micDeviceId);
    } catch (err) {
      if (gen !== this.micGen) return;
      this.micStatus = isDenied(err) ? 'denied' : 'unavailable';
      console.warn('[voice] microphone unavailable; listening only', err);
      this.emit();
      return;
    }
    if (gen !== this.micGen || !this.on) {
      mic.stop();
      return;
    }
    this.mic?.stop();
    this.mic = mic;
    this.micStatus = 'ready';
    for (const p of this.peers.values()) this.attachMic(p);
    this.updateTrack();
    this.emit();
  }

  private releaseMic(): void {
    this.micGen++;
    if (this.mic) {
      for (const p of this.peers.values()) p.transceiver?.sender.replaceTrack(null).catch(() => {});
      this.mic.stop();
    }
    this.mic = null;
    this.micStatus = 'off';
  }

  private updateTrack(): void {
    if (this.mic) this.mic.track.enabled = this.transmitting;
  }

  private applyVolumes(): void {
    for (const p of this.peers.values())
      p.audio?.setVolume(this.mutedIds.has(p.id) ? 0 : this.settings.volume);
  }
}
