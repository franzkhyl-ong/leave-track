import { type NextRequest, NextResponse } from 'next/server';
import { LOGIN_PATH, SESSION_COOKIE } from '@/lib/auth/access';
import { revokeSession } from '@/lib/data/sessions';
import { logger } from '@/lib/logger';

/**
 * POST /api/auth/sign-out — the Sign out button, a plain same-origin form post. Ends the session
 * in the database (not just the cookie), clears the cookie, and always answers 303 → /login, the
 * one API answer that is a redirect: a browser form follows it.
 * - Public (no session needed), so a session that has already ended — 8 hours since sign-in, or a
 *   second click — still lands on /login. As a server action it didn't: the proxy answered the
 *   action's POST with a redirect, and the page showed "Something went wrong".
 * - Never fails: the user asked to leave, so a database error is logged and the cookie still goes.
 * - Cross-site posts are refused by the proxy (403), so another site can't sign anyone out.
 * - No rate limit: it writes nothing but the user's own session, and an unknown token is a no-op.
 */
const log = logger.child({ module: 'sign-in' });

export async function POST(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (token !== undefined) {
    try {
      await revokeSession(token);
    } catch (error) {
      log.error({ err: error }, 'Sign-out: session not revoked');
    }
  }
  const response = NextResponse.redirect(new URL(LOGIN_PATH, request.url), 303);
  response.cookies.delete(SESSION_COOKIE);
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
