import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  FORBIDDEN_PATH,
  isRole,
  LOGIN_PATH,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
} from '@/lib/auth/access';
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
  const store = await cookies();
  const role = store.get(SESSION_COOKIE)?.value;
  if (!isRole(role)) return null;
  return { role, user: getMockUserForRole(role), isMock: true };
}

export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect(LOGIN_PATH);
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
