// Seams of the voice module: the small slices of WebRTC / media APIs the VoiceManager uses, so its
// logic runs in Node tests with fakes. browser.ts implements them with the real APIs.
import type { IceServerConfig, PlayerId } from '@game/shared';

export interface IceCandidateLike {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
}

export interface SessionDescriptionLike {
  type: 'offer' | 'answer';
  sdp: string;
}

/** A local or remote audio track (MediaStreamTrack). */
export interface TrackLike {
  enabled: boolean;
  stop(): void;
}

export interface TransceiverLike {
  direction: string;
  readonly sender: { replaceTrack(track: TrackLike | null): Promise<void> };
}

/** The part of RTCPeerConnection the manager uses. */
export interface PeerLike {
  readonly connectionState: string;
  readonly remoteDescription: unknown;
  onicecandidate: ((ev: { candidate: IceCandidateLike | null }) => void) | null;
  ontrack: ((ev: { track: TrackLike }) => void) | null;
  onconnectionstatechange: (() => void) | null;
  addTransceiver(kind: 'audio', init: { direction: 'sendrecv' }): TransceiverLike;
  getTransceivers(): TransceiverLike[];
  createOffer(): Promise<SessionDescriptionLike>;
  createAnswer(): Promise<SessionDescriptionLike>;
  setLocalDescription(d: SessionDescriptionLike): Promise<void>;
  setRemoteDescription(d: SessionDescriptionLike): Promise<void>;
  addIceCandidate(c: IceCandidateLike): Promise<void>;
  close(): void;
}

/** Microphone capture: the track plus a level meter on it. */
export interface MicCapture {
  readonly track: TrackLike;
  /** RMS level 0..1 right now. */
  level(): number;
  /** Stops the track (releases the device) and the meter. */
  stop(): void;
}

/** Playback of one remote player's voice, with a level meter. */
export interface RemoteAudio {
  /** 0..1 (0 = muted). */
  setVolume(v: number): void;
  level(): number;
  dispose(): void;
}

export interface VoiceDeps {
  createPeer(iceServers: IceServerConfig[]): PeerLike;
  /** Rejects with a DOMException named NotAllowedError when the user/browser denies the mic. */
  getMic(deviceId: string): Promise<MicCapture>;
  playRemote(track: TrackLike): RemoteAudio;
  now(): number;
  /** setTimeout; returns a cancel function. */
  schedule(fn: () => void, ms: number): () => void;
}

export type MicStatus = 'off' | 'pending' | 'ready' | 'denied' | 'unavailable';

/** What the UI shows (lobby list, scoreboard, HUD voice box). */
export interface VoiceUiState {
  enabled: boolean;
  /** Your mic is live right now (PTT held, or open mic). */
  transmitting: boolean;
  /** You are transmitting and (open mic) actually making sound. Drives "you are talking". */
  selfTalking: boolean;
  /** Other players currently talking (and not muted by you). */
  talking: PlayerId[];
  /** Players you muted. */
  muted: PlayerId[];
  mic: MicStatus;
}

export const VOICE_UI_OFF: VoiceUiState = {
  enabled: false,
  transmitting: false,
  selfTalking: false,
  talking: [],
  muted: [],
  mic: 'off',
};
