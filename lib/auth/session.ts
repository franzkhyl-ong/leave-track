import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  FORBIDDEN_PATH,
  isRole,
  LOGIN_PATH,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
} from '@/lib/auth/access';
import { AppError } from '@/lib/api/errors';
import { isMockAuthEnabled } from '@/lib/env';
import { getMockUserForRole } from '@/lib/mock';
import { type Role, type User } from '@/lib/types/domain';

/**
 * ⚠ DAY 0 MOCK SESSION — not authentication. See ADR-LeaveTrack-E001.
 * Day 1 replaces how the session is established; callers of getSession()/
 * requireSession()/requireRole() do not change.
 */
export interface Session {
  role: Role;
  user: User;
  isMock: true;
}

export async function getSession(): Promise<Session | null> {
  // Read cookies FIRST: it marks every caller as request-dependent. Returning
  // before this let `next build` prerender authenticated pages as static — with
  // the build machine's env baked in (a permanent redirect to /login).
  const store = await cookies();
  // A mock-role cookie is only a session while mock auth is enabled — never in
  // production, even if someone sends a forged cookie.
  if (!isMockAuthEnabled()) return null;
  const role = store.get(SESSION_COOKIE)?.value;
  if (!isRole(role)) return null;
  return { role, user: getMockUserForRole(role), isMock: true };
}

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
