'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { z } from 'zod';
import { LOGIN_PATH, safeRedirectPath, SESSION_COOKIE } from '@/lib/auth/access';
import { sessionCookieOptions } from '@/lib/auth/session';
import { getAuthClient } from '@/lib/auth/supabase';
import { clientKey } from '@/lib/client-key';
import {
  claimAttempt,
  createSession,
  findUserByEmail,
  markAttemptSucceeded,
  revokeSession,
  type LimitLayer,
} from '@/lib/data/sessions';
import { logger } from '@/lib/logger';
import { captureMessage } from '@/lib/monitoring/sentry';

/**
 * Sign-in with an emailed 6-digit code (TASK-019, ADR-LeaveTrack-E003). Supabase Auth sends and
 * checks the code; LeaveTrack then starts its own session for the matching `users` row.
 * - The answer to "send me a code" is the same whether or not the email has an account — in
 *   words and in time: the code is sent after the response (`after()`), and a code for an
 *   unknown address is still checked with Supabase.
 * - Limits per 15 minutes, claimed atomically before Supabase is called (SIGN_IN_LIMITS,
 *   TASK-027): per address *and* client — so a stranger can't use up a colleague's attempts —
 *   per client across all addresses, and a ceiling per address across all clients. A client is a
 *   keyed hash of its network address (lib/client-key.ts), never the address itself.
 * - Address-level limits answer like a normal request, so they reveal nothing about accounts;
 *   only the per-client limit says so ("from this network"), which is about the caller.
 * - Logs never contain the email address or the code.
 */

export interface SignInState {
  step: 'email' | 'code';
  /** The address a code was requested for (lower-cased), carried into the code step. */
  email?: string;
  notice?: string;
  error?: string;
}

const SENT_NOTICE =
  'If that email is registered, we’ve sent a 6-digit code to it. The code expires in 10 minutes — if it doesn’t arrive in a few minutes, send a new one.';
const NOT_CONFIGURED = 'Sign-in isn’t configured for this environment.';
const UNAVAILABLE = 'Sign-in is unavailable right now. Try again in a few minutes.';
const WRONG_CODE = 'That code is wrong or has expired. Check it, or send a new one.';
const TOO_MANY_WRONG = 'Too many wrong codes. Send a new code in 15 minutes.';
const CLIENT_LIMIT = 'Too many sign-in attempts from this network. Try again in 15 minutes.';
// The same for every address, registered or not — so it says nothing about accounts.
const ADDRESS_LIMIT = 'Too many code requests for this address right now. Try again in 15 minutes.';

/** A limit was hit: logged and reported by layer only — never the address or the client. */
async function limitReached(kind: 'send' | 'verify', layer: LimitLayer) {
  log.warn({ kind, layer }, 'Sign-in limit reached');
  await captureMessage(`Sign-in limit reached: ${layer} (${kind})`, 'warning', {
    source: 'sign-in',
  });
}

const log = logger.child({ module: 'sign-in' });

const emailSchema = z
  .string({ error: 'Enter your work email' })
  .max(320, { error: 'Enter a valid email address, like name@company.com' })
  .trim()
  .toLowerCase()
  .pipe(z.email({ error: 'Enter a valid email address, like name@company.com' }).max(254));

const codeSchema = z
  .string({ error: 'Enter the 6-digit code from the email' })
  .max(32, { error: 'Enter the 6-digit code from the email' })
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
    const claimed = await claimAttempt(email, 'send', clientKey(await headers()));
    if ('blocked' in claimed) {
      await limitReached('send', claimed.blocked);
      // Your own repeated requests (`pair`) answer like a normal one — codes did go out. The
      // client and address limits say so honestly: neither depends on whether the address has an
      // account, so neither reveals one (code review, TASK-027).
      if (claimed.blocked === 'client') return { step: 'email', email, error: CLIENT_LIMIT };
      if (claimed.blocked === 'address') return { step: 'email', email, error: ADDRESS_LIMIT };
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
    // Recorded as a wrong code until it checks out, so parallel guesses all count. The send
    // limits are never checked here: a code already sent still works (TASK-027 AC2).
    const claimed = await claimAttempt(email.data, 'verify', clientKey(await headers()));
    if ('blocked' in claimed) {
      await limitReached('verify', claimed.blocked);
      return { ...back, error: claimed.blocked === 'client' ? CLIENT_LIMIT : TOO_MANY_WRONG };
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
