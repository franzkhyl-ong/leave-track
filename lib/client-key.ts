import { createHmac, randomBytes, randomUUID } from 'node:crypto';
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
 *   must not reset the limits. IPv4 is kept whole, including IPv4 written as IPv6 (::ffff:…).
 * - HMAC-SHA-256 with a server secret, so a key can't be reversed by hashing all 4 billion IPv4
 *   addresses: CLIENT_KEY_SECRET, else CRON_SECRET (also server-only, set in production), else —
 *   development and tests only — a fixed key. Production never uses a key that is in the repo
 *   (code review, TASK-027).
 * - In production, a request with no usable address gets a key of its own: one shared "unknown"
 *   bucket would let anyone lock everyone out. Only the per-address ceiling applies to it.
 */

const DEV_SECRET = 'leavetrack-dev-client-key-secret-not-for-production';
const PROCESS_SECRET = randomBytes(32).toString('hex');
const warned = new Set<string>();

function warnOnce(what: string, message: string) {
  if (warned.has(what)) return;
  warned.add(what);
  logger.warn({ module: 'client-key' }, message);
}

function secret(): string {
  const env = getEnv();
  if (env.CLIENT_KEY_SECRET) return env.CLIENT_KEY_SECRET;
  if (env.APP_ENV !== 'production') return DEV_SECRET;
  if (env.CRON_SECRET) {
    warnOnce('secret', 'CLIENT_KEY_SECRET is not set; keying client hashes with CRON_SECRET');
    return `client-key:${env.CRON_SECRET}`;
  }
  // No server secret at all: still never the repo's key — a per-process random one. Limits still
  // work within an instance, and the stored hashes can't be reversed.
  warnOnce('secret', 'No CLIENT_KEY_SECRET or CRON_SECRET; using a per-process random key');
  return PROCESS_SECRET;
}

/** The client's network address, normalised: IPv6 → its /64 prefix. "local" when unknown. */
export function clientAddress(headers: Pick<Headers, 'get'>): string {
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const candidate = (forwarded || headers.get('x-real-ip')?.trim() || '').replace(/^\[|\]$/g, '');
  // IPv4 written as IPv6 is that IPv4 address — not the shared ::/64 (code review, TASK-027).
  const address = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(candidate)?.[1] ?? candidate;
  const kind = isIP(address);
  if (kind === 4) return address;
  if (kind === 6) return ipv6Prefix64(address);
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
  let address = clientAddress(headers);
  if (address === 'local' && getEnv().APP_ENV === 'production') {
    warnOnce('address', 'No usable client address on a request; giving it a key of its own');
    address = `unknown:${randomUUID()}`;
  }
  return createHmac('sha256', secret()).update(address).digest('hex');
}
