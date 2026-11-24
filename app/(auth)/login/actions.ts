'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { LOGIN_PATH, safeRedirectPath, SESSION_COOKIE } from '@/lib/auth/access';
import { sessionCookieOptions } from '@/lib/auth/session';
import { isMockAuthEnabled } from '@/lib/env';
import { logger } from '@/lib/logger';
import { ROLES } from '@/lib/types/domain';

/**
 * ⚠ DAY 0 MOCK SIGN-IN (ADR-LeaveTrack-E001). Accepts any email; no credentials
 * are checked. Day 1 replaces the body of signIn with the real provider and
 * keeps setting the same session shape. Refuses outright when APP_ENV=production.
 */

export interface SignInState {
  error?: string;
}

const signInSchema = z.object({
  email: z.string().trim().max(254).optional(),
  role: z.enum(ROLES, { error: 'Choose a role to continue' }),
  next: z.string().optional(),
});

export async function signIn(_previous: SignInState, formData: FormData): Promise<SignInState> {
  if (!isMockAuthEnabled()) {
    logger.warn('Mock sign-in attempted while disabled');
    return { error: 'Demo sign-in is disabled in this environment.' };
  }

  const parsed = signInSchema.safeParse({
    email: formData.get('email') ?? undefined,
    role: formData.get('role') ?? undefined,
    next: formData.get('next') ?? undefined,
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Check the form and try again' };
  }

  const store = await cookies();
  store.set(SESSION_COOKIE, parsed.data.role, sessionCookieOptions());
  logger.info({ role: parsed.data.role }, 'Mock session started');

  redirect(safeRedirectPath(parsed.data.next));
}

export async function signOut(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
  redirect(LOGIN_PATH);
}
