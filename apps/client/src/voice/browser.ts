// Real browser implementations of the voice seams (types.ts): RTCPeerConnection, getUserMedia with
// echo cancellation / noise suppression / auto gain, <audio> playback, and AnalyserNode meters.
// Not unit-tested (needs a browser); the logic that drives it is in voiceManager.ts.
import type { IceServerConfig } from '@game/shared';
import type { MicCapture, PeerLike, RemoteAudio, TrackLike, VoiceDeps } from './types';

let ctx: AudioContext | null = null;

/** One shared AudioContext, only for level meters (playback goes through <audio> elements). */
function audioContext(): AudioContext | null {
  if (ctx) return ctx;
  try {
    ctx = new AudioContext();
  } catch {
    return null;
  }
  return ctx;
}

/** Browsers start an AudioContext suspended until a user gesture; call from key/click handlers. */
export function resumeVoiceAudio(): void {
  if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
}

interface Meter {
  level(): number;
  dispose(): void;
}

function meter(stream: MediaStream): Meter {
  const ac = audioContext();
  if (!ac) return { level: () => 0, dispose: () => {} };
  const src = ac.createMediaStreamSource(stream);
  const an = ac.createAnalyser();
  an.fftSize = 512;
  src.connect(an);
  const buf = new Float32Array(an.fftSize);
  return {
    level() {
      an.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      return Math.sqrt(sum / buf.length);
    },
    dispose() {
      src.disconnect();
      an.disconnect();
    },
  };
}

const AUDIO_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

async function getMic(deviceId: string): Promise<MicCapture> {
  const md = navigator.mediaDevices as MediaDevices | undefined;
  // No mediaDevices outside a secure context (HTTPS or localhost).
  if (!md?.getUserMedia) throw new DOMException('getUserMedia unavailable', 'NotSupportedError');
  let stream: MediaStream;
  try {
    stream = await md.getUserMedia({
      audio: deviceId ? { ...AUDIO_CONSTRAINTS, deviceId: { exact: deviceId } } : AUDIO_CONSTRAINTS,
      video: false,
    });
  } catch (err) {
    // The saved device was unplugged: fall back to the default one.
    if (!deviceId || (err as DOMException).name !== 'OverconstrainedError') throw err;
    stream = await md.getUserMedia({ audio: AUDIO_CONSTRAINTS, video: false });
  }
  const track = stream.getAudioTracks()[0];
  if (!track) throw new DOMException('no audio track', 'NotFoundError');
  track.enabled = false;
  resumeVoiceAudio();
  const m = meter(stream);
  return {
    track,
    level: () => m.level(),
    stop() {
      m.dispose();
      for (const t of stream.getTracks()) t.stop();
    },
  };
}

function playRemote(track: TrackLike): RemoteAudio {
  const stream = new MediaStream([track as MediaStreamTrack]);
  // Chrome only feeds a remote WebRTC stream into WebAudio while a media element plays it, so the
  // <audio> element does the playback and the meter just listens.
  const el = new Audio();
  el.autoplay = true;
  el.srcObject = stream;
  el.play().catch(() => {
    // Autoplay blocked until a user gesture; retried on the next key press (resumeVoiceAudio).
    pendingPlay.add(el);
  });
  const m = meter(stream);
  return {
    setVolume(v) {
      el.volume = Math.min(1, Math.max(0, v));
      el.muted = v <= 0;
    },
    level: () => m.level(),
    dispose() {
      pendingPlay.delete(el);
      m.dispose();
      el.pause();
      el.srcObject = null;
    },
  };
}

const pendingPlay = new Set<HTMLAudioElement>();

/** Retries playback that autoplay blocked. Call from a user gesture. */
export function retryBlockedPlayback(): void {
  for (const el of pendingPlay) {
    el.play()
      .then(() => pendingPlay.delete(el))
      .catch(() => {});
  }
  resumeVoiceAudio();
}

export function browserVoiceDeps(): VoiceDeps {
  return {
    createPeer: (iceServers: IceServerConfig[]) =>
      new RTCPeerConnection({ iceServers }) as unknown as PeerLike,
    getMic,
    playRemote,
    now: () => performance.now(),
    schedule(fn, ms) {
      const t = window.setTimeout(fn, ms);
      return () => window.clearTimeout(t);
    },
  };
}

export interface MicDevice {
  id: string;
  label: string;
}

/** Audio inputs for the settings screen. Labels are blank until the mic was allowed once. */
export async function listMicrophones(): Promise<MicDevice[]> {
  const md = navigator.mediaDevices as MediaDevices | undefined;
  if (!md?.enumerateDevices) return [];
  try {
    const all = await md.enumerateDevices();
    return all
      .filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default')
      .map((d, i) => ({ id: d.deviceId, label: d.label || `Microphone ${i + 1}` }));
  } catch {
    return [];
  }
}

/** True when WebRTC exists here (it doesn't in some locked-down browsers). */
export function voiceSupported(): boolean {
  return typeof RTCPeerConnection !== 'undefined';
}
