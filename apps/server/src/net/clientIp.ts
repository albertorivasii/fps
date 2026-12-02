// Works out the client IP used for join rate limiting (see TRUST_PROXY in env.ts).
import type { IncomingMessage } from 'node:http';
import { isIPv4 } from 'node:net';
import type { TrustProxy } from '../env';

/** Strips the IPv4-mapped IPv6 prefix so "::ffff:1.2.3.4" and "1.2.3.4" are one key. */
export function normalizeIp(ip: string): string {
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  return m ? m[1]! : ip;
}

/** Loopback, RFC 1918, CGNAT, link-local, and IPv6 ULA/link-local addresses. */
export function isPrivateIp(raw: string): boolean {
  const ip = normalizeIp(raw).toLowerCase();
  if (isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254)
    );
  }
  return ip === '::1' || ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('fe80:');
}

export function clientIp(req: IncomingMessage, trust: TrustProxy): string {
  const peer = normalizeIp(req.socket.remoteAddress ?? 'unknown');
  const header = req.headers['x-forwarded-for'];
  const xff = Array.isArray(header) ? header.join(',') : header;
  if (!xff || trust === 'false') return peer;
  if (trust === 'auto' && !isPrivateIp(peer)) return peer;
  // The right-most hop was appended by the proxy we trust; anything left of it is client-supplied.
  const hops = xff
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const last = hops[hops.length - 1];
  return last ? normalizeIp(last) : peer;
}
