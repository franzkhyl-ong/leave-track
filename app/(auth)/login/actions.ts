'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { z } from 'zod';
import { LOGIN_PATH, safeRedirectPath, SESSION_COOKIE } from '@/lib/auth/access';
import { sessionCookieOptions } from '@/lib/auth/session';
import { getAuthClient } from '@/lib/auth/supabase';
import {
  claimAttempt,
  createSession,
  findUserByEmail,
  markAttemptSucceeded,
  revokeSession,
} from '@/lib/data/sessions';
import { logger } from '@/lib/logger';

/**
 * Sign-in with an emailed 6-digit code (TASK-019, ADR-LeaveTrack-E003). Supabase Auth sends and
 * checks the code; LeaveTrack then starts its own session for the matching `users` row.
 * - The answer to "send me a code" is the same whether or not the email has an account — in
 *   words and in time: the code is sent after the response (`after()`), and a code for an
 *   unknown address is still checked with Supabase.
 * - At most 3 code requests and 5 wrong codes per email per 15 minutes, claimed atomically
 *   before Supabase is called, so parallel requests can't get past the limit.
 * - Logs never contain the email address or the code.
 */

export interface SignInState {
  step: 'email' | 'code';
  /** The address a code was requested for (lower-cased), carried into the code step. */
  email?: string;
  notice?: string;
  error?: string;
}

const ATTEMPT_WINDOW_MINUTES = 15;
const MAX_CODE_REQUESTS = 3;
const MAX_WRONG_CODES = 5;

const SENT_NOTICE =
  'If that email is registered, we’ve sent a 6-digit code to it. The code expires in 10 minutes — if it doesn’t arrive in a few minutes, send a new one.';
const NOT_CONFIGURED = 'Sign-in isn’t configured for this environment.';
const UNAVAILABLE = 'Sign-in is unavailable right now. Try again in a few minutes.';
const WRONG_CODE = 'That code is wrong or has expired. Check it, or send a new one.';

const log = logger.child({ module: 'sign-in' });

const emailSchema = z
  .string({ error: 'Enter your work email' })
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: 'Enter a valid email address, like name@company.com' }).max(254));

const codeSchema = z
  .string({ error: 'Enter the 6-digit code from the email' })
  .transform((value) => value.replace(/\s/g, ''))
  .pipe(z.string().regex(/^\d{6}$/, { error: 'Enter the 6-digit code from the email' }));

const field = (formData: FormData, name: string) => formData.get(name) ?? undefined;

/** One action for the whole form; the button pressed says what to do (`intent`). */
export async function signIn(previous: SignInState, formData: FormData): Promise<SignInState> {
  const intent = formData.get('intent');
  if (intent === 'restart') return { step: 'email' };
  if (intent === 'verify') return verifyCode(previous, formData);
  return requestCode(formData);
}

async function requestCode(formData: FormData): Promise<SignInState> {
  // Echoed back on errors so the field keeps what was typed (React resets the form after an action).
  const typed = String(formData.get('email') ?? '').slice(0, 254);
  const client = getAuthClient();
  if (!client) return { step: 'email', email: typed, error: NOT_CONFIGURED };

  const parsed = emailSchema.safeParse(field(formData, 'email'));
  if (!parsed.success) {
    return { step: 'email', email: typed, error: parsed.error.issues[0]?.message };
  }
  const email = parsed.data;

  try {
    // Claimed for every address, registered or not, so the limit says nothing either.
    const claimed = await claimAttempt(email, 'send', {
      limit: MAX_CODE_REQUESTS,
      windowMinutes: ATTEMPT_WINDOW_MINUTES,
    });
    if (!claimed) {
      log.warn('Code request limit reached');
      return { step: 'code', email, notice: SENT_NOTICE };
    }

    const user = await findUserByEmail(email);
    if (user) {
      // After the response: waiting for Supabase here would make a registered address
      // measurably slower to answer than an unknown one.
      after(async () => {
        const { error } = await client.auth.signInWithOtp({
          email,
          options: { shouldCreateUser: true },
        });
        // Never shown to the caller: that would reveal the address has an account.
        if (error) log.error({ status: error.status, code: error.code }, 'Sign-in code not sent');
      });
    }
  } catch (error) {
    log.error({ err: error }, 'Code request failed');
    return { step: 'email', email, error: UNAVAILABLE };
  }
  return { step: 'code', email, notice: SENT_NOTICE };
}

async function verifyCode(previous: SignInState, formData: FormData): Promise<SignInState> {
  const client = getAuthClient();
  if (!client) return { step: 'email', error: NOT_CONFIGURED };

  const email = emailSchema.safeParse(field(formData, 'email'));
  if (!email.success) return { step: 'email', error: email.error.issues[0]?.message };
  const back = { step: 'code' as const, email: email.data, notice: previous.notice };
  const code = codeSchema.safeParse(field(formData, 'code'));
  if (!code.success) return { ...back, error: code.error.issues[0]?.message };

  let token: string;
  try {
    // Recorded as a wrong code until it checks out, so parallel guesses all count.
    const claimed = await claimAttempt(email.data, 'verify', {
      limit: MAX_WRONG_CODES,
      windowMinutes: ATTEMPT_WINDOW_MINUTES,
    });
    if (!claimed) {
      log.warn('Wrong-code limit reached');
      return { ...back, error: 'Too many wrong codes. Send a new code in 15 minutes.' };
    }

    // Asked even for an address with no account, so both take the same time. Without a users
    // row no session can start, whatever Supabase says (TASK-019 AC2).
    const [user, verified] = await Promise.all([
      findUserByEmail(email.data),
      client.auth.verifyOtp({ email: email.data, token: code.data, type: 'email' }),
    ]);
    if (!user || verified.error || verified.data.user?.email !== email.data) {
      return { ...back, error: WRONG_CODE };
    }

    await markAttemptSucceeded(claimed.attemptId);
    ({ token } = await createSession(user.id));
    log.info({ userId: user.id }, 'Signed in');
  } catch (error) {
    log.error({ err: error }, 'Code check failed');
    return { ...back, error: UNAVAILABLE };
  }

  const store = await cookies();
  store.set(SESSION_COOKIE, token, sessionCookieOptions());
  redirect(safeRedirectPath(formData.get('next')));
}

/** Ends the session in the database (not just the cookie), then goes to /login. */
export async function signOut(): Promise<void> {
  const store = await cookies();
  try {
    await revokeSession(store.get(SESSION_COOKIE)?.value);
  } catch (error) {
    // Still clear the cookie: the user asked to leave.
    log.error({ err: error }, 'Sign-out: session not revoked');
  }
  store.delete(SESSION_COOKIE);
  redirect(LOGIN_PATH);
}
