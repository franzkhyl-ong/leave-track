import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import {
  FORBIDDEN_PATH,
  LOGIN_PATH,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
} from '@/lib/auth/access';
import { AppError } from '@/lib/api/errors';
import { asDatabaseUnavailable } from '@/lib/db/availability';
import { findSession } from '@/lib/data/sessions';
import { type Role, type User } from '@/lib/types/domain';

/**
 * The signed-in user (ADR-LeaveTrack-E003). The cookie holds an opaque token; the session and
 * the user — role included — are read from the database on every request, so a role change or a
 * revoked session takes effect at once. Callers of getSession()/requireSession()/requireRole()/
 * requireApiSession() don't change (ADR-LeaveTrack-E001).
 */
export interface Session {
  role: Role;
  user: User;
  sessionId: string;
}

/**
 * Cached per request (React `cache`): the layout and the page both ask, but the session is
 * looked up once. The proxy's own lookup is separate (ADR-LeaveTrack-E003).
 */
export const getSession = cache(async (): Promise<Session | null> => {
  // Read cookies FIRST: it marks every caller as request-dependent. Returning
  // before this let `next build` prerender authenticated pages as static — with
  // the build machine's env baked in (a permanent redirect to /login).
  const store = await cookies();
  let found;
  try {
    found = await findSession(store.get(SESSION_COOKIE)?.value);
  } catch (error) {
    // An outage becomes DatabaseUnavailableError, which the layout shows as "temporarily
    // unavailable" and a route handler answers with 503 (TASK-030).
    throw asDatabaseUnavailable(error) ?? error;
  }
  if (!found) return null;
  return { role: found.user.role, user: found.user, sessionId: found.sessionId };
});

export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect(LOGIN_PATH);
  return session;
}

/** For route handlers: an API caller gets a 401 envelope, never a redirect to /login. */
export async function requireApiSession(): Promise<Session> {
  const session = await getSession();
  if (!session) throw new AppError('UNAUTHORIZED', 'Authentication required');
  return session;
}

export async function requireRole(...roles: Role[]): Promise<Session> {
  const session = await requireSession();
  if (!roles.includes(session.role)) redirect(FORBIDDEN_PATH);
  return session;
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  };
}
