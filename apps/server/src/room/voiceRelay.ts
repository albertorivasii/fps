// Voice chat signaling relay (protocol v7). The server only forwards WebRTC offers/answers/ICE
// between two joined players; audio flows peer to peer and never touches the server.
// The sender's id is stamped here, never taken from the client.
import { VOICE } from '@game/shared';
import type { PlayerId, VoiceRelayMsg, VoiceSignalMsg } from '@game/shared';

/** Token bucket: `burst` tokens, refilled at `perSec`. Injectable clock (ms) for tests. */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly burst: number,
    private readonly perSec: number,
    private readonly now: () => number,
  ) {
    this.tokens = burst;
    this.last = now();
  }

  take(): boolean {
    const t = this.now();
    this.tokens = Math.min(this.burst, this.tokens + ((t - this.last) / 1000) * this.perSec);
    this.last = t;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

export type RelayResult = 'sent' | 'self' | 'no_target' | 'rate_limited';

export interface VoiceRelayPorts {
  /** Sends the relay message to a joined player; false if there is no such player. */
  deliver(to: PlayerId, msg: VoiceRelayMsg): boolean;
  now: () => number;
}

export class VoiceRelay {
  private readonly buckets = new Map<PlayerId, TokenBucket>();

  constructor(
    private readonly ports: VoiceRelayPorts,
    private readonly burst: number = VOICE.signalBurst,
    private readonly perSec: number = VOICE.signalsPerSec,
  ) {}

  relay(from: PlayerId, msg: VoiceSignalMsg): RelayResult {
    if (msg.to === from) return 'self';
    let bucket = this.buckets.get(from);
    if (!bucket) {
      bucket = new TokenBucket(this.burst, this.perSec, this.ports.now);
      this.buckets.set(from, bucket);
    }
    if (!bucket.take()) return 'rate_limited';
    return this.ports.deliver(msg.to, { t: 'voiceSignal', from, data: msg.data })
      ? 'sent'
      : 'no_target';
  }

  /** A player left: drop their limiter. */
  forget(id: PlayerId): void {
    this.buckets.delete(id);
  }
}
