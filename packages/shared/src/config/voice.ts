// Voice chat tuning (WebRTC peer-to-peer audio, signaling relayed by the game server). The runtime
// source of truth. If you change a number here, update the doc in the same commit.

/** One ICE server entry, the same shape as the browser's RTCIceServer. */
export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

/** Used when the server env sets no ICE_SERVERS: a public STUN server, no TURN. */
export const DEFAULT_ICE_SERVERS: readonly IceServerConfig[] = [
  { urls: 'stun:stun.l.google.com:19302' },
];

export const VOICE = {
  /**
   * Largest accepted `voiceSignal` text frame from a client, in characters (an audio-only SDP is
   * about 1.5-4 KB; this leaves room for many codecs/extensions). Other client JSON stays at 1 KB.
   */
  maxSignalChars: 16 * 1024,
  /** Largest SDP string inside a signal. */
  maxSdpChars: 15 * 1024,
  /** Largest ICE candidate line. */
  maxCandidateChars: 1024,
  /** Most ICE servers the env may configure. */
  maxIceServers: 8,
  /**
   * Server relay limit per sender: a token bucket with this burst that refills this many per second.
   * Signals over the limit are dropped (not a disconnect). Connecting to 5 peers needs about
   * 5 x (1 SDP + ~10 ICE candidates).
   */
  signalBurst: 120,
  signalsPerSec: 40,
  /** Client: a remote/local level (RMS, 0..1) above this counts as talking. */
  speakingLevel: 0.02,
  /** Client: the talking flag stays on this long after the level drops (no flicker between words). */
  speakingHoldMs: 300,
  /** Client: how often speaking levels are polled. */
  levelPollMs: 100,
  /** Client: a failed peer connection is retried after this long, at most `maxRetries` times. */
  retryDelayMs: 2000,
  maxRetries: 3,
} as const;
