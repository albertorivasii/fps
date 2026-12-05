// Voice chat settings (part of ClientSettings, saved with the rest in localStorage).
// Self-contained so other settings can be added next to it without touching this file.

export type VoiceMode = 'ptt' | 'open';

export interface VoiceSettings {
  /** Voice chat on/off. Off = no peer connections and no microphone. */
  enabled: boolean;
  /** Push-to-talk (default; the `pushToTalk` binding, T) or open mic. */
  mode: VoiceMode;
  /** Volume of other players' voices, 0..1. */
  volume: number;
  /** Microphone `deviceId`, or '' for the browser default. */
  micDeviceId: string;
}

export const VOICE_VOLUME_RANGE = { min: 0, max: 1, step: 0.05 } as const;

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  enabled: true,
  mode: 'ptt',
  volume: 1,
  micDeviceId: '',
};

/** Repairs untrusted JSON field by field (missing or invalid -> default). */
export function sanitizeVoiceSettings(raw: unknown): VoiceSettings {
  const d = DEFAULT_VOICE_SETTINGS;
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const vol =
    typeof r.volume === 'number' && Number.isFinite(r.volume)
      ? Math.min(VOICE_VOLUME_RANGE.max, Math.max(VOICE_VOLUME_RANGE.min, r.volume))
      : d.volume;
  return {
    enabled: typeof r.enabled === 'boolean' ? r.enabled : d.enabled,
    mode: r.mode === 'ptt' || r.mode === 'open' ? r.mode : d.mode,
    volume: vol,
    micDeviceId:
      typeof r.micDeviceId === 'string' && r.micDeviceId.length <= 256 ? r.micDeviceId : '',
  };
}
