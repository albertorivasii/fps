// Rate limits (doc 05 Security). Both take an injectable clock (ms) so tests don't sleep.
import { VOICE } from '@game/shared';

export const JOIN_FAILURE_LIMIT = 10;
export const JOIN_FAILURE_WINDOW_MS = 60_000;
export const JOIN_BAN_MS = 60_000;

/**
 * "After 10 wrong invite codes per IP per minute, that IP gets rate_limited for 1 minute" (D145).
 * Only wrong invite codes count as failures: they are the only thing worth brute-forcing, and a
 * stale client (version) or a typo'd nickname shouldn't lock out a whole household behind one NAT.
 */
export class JoinRateLimiter {
  private readonly failures = new Map<string, number[]>();
  private readonly bannedUntil = new Map<string, number>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly limit = JOIN_FAILURE_LIMIT,
    private readonly windowMs = JOIN_FAILURE_WINDOW_MS,
    private readonly banMs = JOIN_BAN_MS,
  ) {}

  isBlocked(ip: string): boolean {
    const until = this.bannedUntil.get(ip);
    if (until === undefined) return false;
    if (this.now() < until) return true;
    this.bannedUntil.delete(ip);
    return false;
  }

  /** Records a failed attempt. Returns true if this failure triggered a ban. */
  recordFailure(ip: string): boolean {
    const t = this.now();
    const recent = (this.failures.get(ip) ?? []).filter((x) => t - x < this.windowMs);
    recent.push(t);
    if (recent.length >= this.limit) {
      this.failures.delete(ip);
      this.bannedUntil.set(ip, t + this.banMs);
      return true;
    }
    this.failures.set(ip, recent);
    return false;
  }

  /** Drops expired entries. Call occasionally (e.g. once a minute). */
  prune(): void {
    const t = this.now();
    for (const [ip, until] of this.bannedUntil) if (t >= until) this.bannedUntil.delete(ip);
    for (const [ip, list] of this.failures) {
      const recent = list.filter((x) => t - x < this.windowMs);
      if (recent.length === 0) this.failures.delete(ip);
      else this.failures.set(ip, recent);
    }
  }

  /** For tests and metrics. */
  get trackedIps(): number {
    return new Set([...this.failures.keys(), ...this.bannedUntil.keys()]).size;
  }
}

export const MAX_MESSAGES_PER_SEC = 200;
/**
 * WebSocket max frame. 4 KB covers every message except v7 voice signaling, whose SDP offers can
 * reach VOICE.maxSignalChars; the shared codec still caps every other text frame at 1 KB.
 */
export const MAX_MESSAGE_BYTES = Math.max(4 * 1024, VOICE.maxSignalChars);

/**
 * Per-socket message rate: more than `max` messages in any 1 s window disconnects (doc 05).
 * Uses a sliding window approximated from the current and previous 1 s buckets.
 */
export class MessageRateLimiter {
  private bucketStart: number;
  private current = 0;
  private previous = 0;

  constructor(
    private readonly now: () => number = Date.now,
    private readonly max = MAX_MESSAGES_PER_SEC,
  ) {
    this.bucketStart = now();
  }

  /** Counts one message. Returns false when the socket is over the limit. */
  hit(): boolean {
    const t = this.now();
    const elapsed = t - this.bucketStart;
    if (elapsed >= 1000) {
      const buckets = Math.floor(elapsed / 1000);
      this.previous = buckets === 1 ? this.current : 0;
      this.current = 0;
      this.bucketStart += buckets * 1000;
    }
    this.current++;
    const frac = (t - this.bucketStart) / 1000;
    return this.previous * (1 - frac) + this.current <= this.max;
  }
}
