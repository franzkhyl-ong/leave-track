import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import { getEnv } from '@/lib/env';
import { logger } from '@/lib/logger';

/**
 * Which client a request comes from, for abuse limits (TASK-027) — as a keyed hash, never the
 * address itself: no IP address is stored or logged anywhere.
 *
 * - The address is the first entry of `x-forwarded-for`, which Vercel sets (it overwrites any
 *   value the client sent); else `x-real-ip`; else "local" (dev and tests).
 * - IPv6 is cut to its /64 — one household or office gets a whole /64, and rotating within it
 *   must not reset the limits. IPv4 is kept whole.
 * - HMAC-SHA-256 with CLIENT_KEY_SECRET, so the key can't be reversed by hashing all 4 billion
 *   IPv4 addresses. Without the secret (dev, CI) a fixed key is used; in production that is
 *   logged once — the limits still work, the hashes are just weaker.
 */

const DEV_SECRET = 'leavetrack-dev-client-key-secret-not-for-production';
let warned = false;

function secret(): string {
  const env = getEnv();
  if (env.CLIENT_KEY_SECRET) return env.CLIENT_KEY_SECRET;
  if (env.APP_ENV === 'production' && !warned) {
    warned = true;
    logger.warn(
      { module: 'client-key' },
      'CLIENT_KEY_SECRET is not set; using the development key',
    );
  }
  return DEV_SECRET;
}

/** The client's network address, normalised: IPv6 → its /64 prefix. "local" when unknown. */
export function clientAddress(headers: Pick<Headers, 'get'>): string {
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const candidate = (forwarded || headers.get('x-real-ip')?.trim() || '').replace(/^\[|\]$/g, '');
  const kind = isIP(candidate);
  if (kind === 4) return candidate;
  if (kind === 6) return ipv6Prefix64(candidate);
  return 'local';
}

/** The first four groups of an IPv6 address (its /64), expanded and lower-cased. */
function ipv6Prefix64(address: string): string {
  const [head = '', tail = ''] = address.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = address.includes('::') ? (tail ? tail.split(':') : []) : [];
  const groups = address.includes('::')
    ? [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right]
    : left;
  return `${groups
    .slice(0, 4)
    .map((group) => group.padStart(4, '0'))
    .join(':')}::/64`;
}

/** The client key stored with sign-in attempts: an HMAC of the normalised address. */
export function clientKey(headers: Pick<Headers, 'get'>): string {
  return createHmac('sha256', secret()).update(clientAddress(headers)).digest('hex');
}
