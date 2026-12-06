import { NextResponse, type NextRequest } from 'next/server';
import {
  canAccess,
  FORBIDDEN_PATH,
  HOME_PATH,
  isPublicPath,
  LOGIN_PATH,
  SESSION_COOKIE,
} from '@/lib/auth/access';
import { guardApiRequest } from '@/lib/api/guard';
import { fail } from '@/lib/api/response';
import { findSession } from '@/lib/data/sessions';
import { logger } from '@/lib/logger';
import { captureError } from '@/lib/monitoring/sentry';
import { type Role } from '@/lib/types/domain';

/**
 * Route guard (Next.js 16 proxy, Node.js runtime). Looks the session cookie up in the
 * database (ADR-LeaveTrack-E003): the role comes from `users`, never from the cookie.
 *
 * Pages re-check access with requireSession()/requireRole() — never rely on
 * the proxy alone.
 *
 * API requests are checked first (TASK-028): the method, the query length, and that a write
 * comes from this app (lib/api/guard.ts).
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const isApi = pathname.startsWith('/api/');

  if (isApi) {
    const refused = guardApiRequest(request);
    if (refused) return refused;
  }

  // Public paths need no session; /login only uses one to send a signed-in user home.
  if (isPublicPath(pathname) && pathname !== LOGIN_PATH) return NextResponse.next();

  let role: Role | null = null;
  if (token !== undefined) {
    try {
      role = (await findSession(token))?.user.role ?? null;
    } catch (error) {
      // No database: an API caller gets a 503; a page (or /login) goes on to render, and
      // requireSession() shows the error page instead of a login loop.
      logger.error({ err: error, path: pathname }, 'Proxy: session lookup failed');
      if (isApi) {
        // Reported here: no route runs after this. A page's failure is reported by its render
        // (instrumentation.ts), so reporting it here too would count it twice (TASK-023).
        await captureError(error, { source: 'proxy', path: pathname, method: request.method });
        return fail('SERVICE_UNAVAILABLE', 'Service unavailable');
      }
      return NextResponse.next();
    }
  }

  if (pathname === LOGIN_PATH) {
    if (role) return NextResponse.redirect(new URL(HOME_PATH, request.url));
    const response = NextResponse.next();
    // An ended session lands here: drop its cookie so later requests don't look it up again.
    if (token !== undefined) response.cookies.delete(SESSION_COOKIE);
    return response;
  }

  if (!role) {
    if (isApi) return fail('UNAUTHORIZED', 'Authentication required');
    const loginUrl = new URL(LOGIN_PATH, request.url);
    if (pathname !== '/') loginUrl.searchParams.set('next', `${pathname}${search}`);
    const response = NextResponse.redirect(loginUrl);
    if (token !== undefined) response.cookies.delete(SESSION_COOKIE);
    return response;
  }

  if (!canAccess(pathname, role)) {
    if (isApi) return fail('FORBIDDEN', 'You do not have access to this resource');
    return NextResponse.redirect(new URL(FORBIDDEN_PATH, request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    // Everything except Next internals and static assets.
    '/((?!_next/static|_next/image|favicon.ico|icon.svg|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?)$).*)',
    // Every API path, even one ending like a file (/api/audit/x.png) — the API checks never skip
    // a route (code review, TASK-028).
    '/api/:path*',
  ],
};
