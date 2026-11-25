import { NextResponse, type NextRequest } from 'next/server';
import {
  canAccess,
  FORBIDDEN_PATH,
  HOME_PATH,
  isPublicPath,
  isRole,
  LOGIN_PATH,
  SESSION_COOKIE,
} from '@/lib/auth/access';
import { fail } from '@/lib/api/response';
import { isMockAuthEnabled } from '@/lib/env';

/**
 * Route guard (Next.js 16 proxy). Day 0: reads the mock-role cookie
 * (ADR-LeaveTrack-E001). Day 1 changes how the cookie is issued, not this guard.
 *
 * Pages re-check access with requireSession()/requireRole() — never rely on
 * the proxy alone.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const rawRole = request.cookies.get(SESSION_COOKIE)?.value;
  // Same rule as getSession(): the mock cookie means nothing when mock auth is off.
  const role = isMockAuthEnabled() && isRole(rawRole) ? rawRole : null;
  const isApi = pathname.startsWith('/api/');

  if (isPublicPath(pathname)) {
    if (pathname === LOGIN_PATH && role) {
      return NextResponse.redirect(new URL(HOME_PATH, request.url));
    }
    return NextResponse.next();
  }

  if (!role) {
    if (isApi) return fail('UNAUTHORIZED', 'Authentication required');
    const loginUrl = new URL(LOGIN_PATH, request.url);
    if (pathname !== '/') loginUrl.searchParams.set('next', `${pathname}${search}`);
    const response = NextResponse.redirect(loginUrl);
    if (rawRole !== undefined) response.cookies.delete(SESSION_COOKIE);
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
  ],
};
