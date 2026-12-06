import { type NextRequest } from 'next/server';
import { fail } from '@/lib/api/response';
import { findApiRoute, WRITE_METHODS } from '@/lib/api/routes';
import { logger } from '@/lib/logger';

/**
 * Checks every API request before anything else runs (TASK-028, OWASP API Top 10), in the proxy:
 * - a method the route doesn't accept → 405 in the standard envelope, with `Allow`;
 * - a query string over 2 KB → 400;
 * - a write from another site → 403: a browser's `Sec-Fetch-Site: cross-site`, or an `Origin`
 *   whose host isn't this app's. A request with neither header (curl, a script) passes — it has
 *   no browser cookie to borrow, which is what a cross-site request would exploit. Routes called
 *   by servers (the cron's Bearer secret) are exempt.
 * Returns the refusal, or null to carry on.
 */

export const MAX_QUERY_LENGTH = 2048;

const log = logger.child({ module: 'api-guard' });

/** The host the browser used: Vercel's forwarded host, else the Host header. */
function requestHost(request: NextRequest): string {
  return (
    request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    request.headers.get('host') ||
    request.nextUrl.host
  ).toLowerCase();
}

function isCrossSite(request: NextRequest): boolean {
  if (request.headers.get('sec-fetch-site') === 'cross-site') return true;
  const origin = request.headers.get('origin');
  if (origin === null) return false;
  try {
    return new URL(origin).host.toLowerCase() !== requestHost(request);
  } catch {
    return true; // "null" (a sandboxed frame) or garbage: not this app
  }
}

export function guardApiRequest(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const route = findApiRoute(pathname);
  if (!route) return null;

  const method = request.method.toUpperCase();
  const allowed: readonly string[] = route.methods;
  const accepts = allowed.includes(method) || (method === 'HEAD' && allowed.includes('GET'));
  if (!accepts) {
    return fail('METHOD_NOT_ALLOWED', `This address doesn’t accept ${method} requests`, {
      headers: { Allow: route.methods.join(', ') },
    });
  }

  if (search.length > MAX_QUERY_LENGTH) {
    return fail('VALIDATION_ERROR', 'That address is too long');
  }

  if (WRITE_METHODS.has(method) && !route.originExempt && isCrossSite(request)) {
    // The path only: never the origin value or anything from the request body.
    log.warn({ path: pathname }, 'Cross-site write refused');
    return fail('FORBIDDEN', 'Cross-site requests aren’t allowed');
  }
  return null;
}
