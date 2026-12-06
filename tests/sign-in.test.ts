// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { USER_IDS, users } from '@/lib/mock/fixtures';

/**
 * TASK-019 — the sign-in server actions (ADR-LeaveTrack-E003), with Supabase Auth, the data
 * layer, cookies and the logger mocked. Sessions and attempt counts against Postgres are in
 * tests/db/sessions.db.test.ts.
 */

const jar = vi.hoisted(() => ({
  set: vi.fn(),
  delete: vi.fn(),
  value: undefined as string | undefined,
}));
// The caller's network (TASK-027): Vercel's x-forwarded-for, hashed by lib/client-key.ts.
const client = vi.hoisted(() => ({ ip: '203.0.113.7' }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-forwarded-for': client.ip }),
  cookies: async () => ({
    get: (name: string) => (jar.value ? { name, value: jar.value } : undefined),
    set: jar.set,
    delete: jar.delete,
  }),
}));

class Redirect extends Error {
  constructor(readonly to: string) {
    super(`redirect ${to}`);
  }
}
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Redirect(to);
  },
}));

// after() runs its callback once the response has gone; here it is queued until flushAfter().
const deferred = vi.hoisted(() => [] as (() => Promise<unknown>)[]);
vi.mock('next/server', () => ({ after: (task: () => Promise<unknown>) => deferred.push(task) }));
const flushAfter = async () => {
  for (const task of deferred.splice(0)) await task();
};

const auth = vi.hoisted(() => ({ signInWithOtp: vi.fn(), verifyOtp: vi.fn() }));
const configured = vi.hoisted(() => ({ on: true }));
vi.mock('@/lib/auth/supabase', () => ({
  getAuthClient: () => (configured.on ? { auth } : null),
  isSignInConfigured: () => configured.on,
}));

const data = vi.hoisted(() => ({
  claimAttempt: vi.fn(),
  markAttemptSucceeded: vi.fn(),
  findUserByEmail: vi.fn(),
  createSession: vi.fn(),
  revokeSession: vi.fn(),
}));
vi.mock('@/lib/data/sessions', () => data);

const captureMessage = vi.hoisted(() => vi.fn());
vi.mock('@/lib/monitoring/sentry', () => ({ captureMessage }));

const logged = vi.hoisted(() => [] as unknown[]);
vi.mock('@/lib/logger', () => {
  const record = (...args: unknown[]) => logged.push(args);
  const log = { info: record, warn: record, error: record, child: () => log };
  return { logger: log };
});

const { signIn, signOut } = await import('@/app/(auth)/login/actions');

const MAYA = users.find((user) => user.id === USER_IDS.maya)!;
const TOKEN = 'a'.repeat(43);

function form(fields: Record<string, string>) {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) formData.set(key, value);
  return formData;
}

const send = (email: string) => signIn({ step: 'email' }, form({ intent: 'send', email }));
const verify = (email: string, code: string, extra: Record<string, string> = {}) =>
  signIn({ step: 'code', email }, form({ intent: 'verify', email, code, ...extra }));

/** Runs an action that should redirect; returns where to. */
async function redirectOf(action: Promise<unknown>) {
  const error = await action.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(Redirect);
  return (error as Redirect).to;
}

beforeEach(() => {
  configured.on = true;
  jar.value = undefined;
  jar.set.mockReset();
  jar.delete.mockReset();
  logged.length = 0;
  auth.signInWithOtp.mockReset().mockResolvedValue({ data: {}, error: null });
  auth.verifyOtp
    .mockReset()
    .mockResolvedValue({ data: { user: { email: MAYA.email } }, error: null });
  deferred.length = 0;
  data.claimAttempt.mockReset().mockResolvedValue({ attemptId: 'attempt-1' });
  captureMessage.mockReset().mockResolvedValue(undefined);
  client.ip = '203.0.113.7';
  data.markAttemptSucceeded.mockReset().mockResolvedValue(undefined);
  data.findUserByEmail
    .mockReset()
    .mockImplementation(async (email: string) => (email === MAYA.email ? MAYA : null));
  data.createSession.mockReset().mockResolvedValue({ token: TOKEN, expiresAt: new Date() });
  data.revokeSession.mockReset().mockResolvedValue(undefined);
});

describe('asking for a code', () => {
  it('emails a code to a registered address (lower-cased) and moves to the code step', async () => {
    const state = await send('  Maya.Santos@Example.com ');
    // Sent after the response, so a registered address answers as fast as an unknown one.
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
    await flushAfter();
    expect(auth.signInWithOtp).toHaveBeenCalledWith({
      email: MAYA.email,
      options: { shouldCreateUser: true },
    });
    expect(state).toMatchObject({ step: 'code', email: MAYA.email });
    expect(state.notice).toMatch(/If that email is registered/);
  });

  it('gives an unknown address the same answer, and sends nothing (TASK-019 AC2)', async () => {
    const known = await send(MAYA.email);
    await flushAfter();
    auth.signInWithOtp.mockClear();
    const unknown = await send('nobody@example.com');
    expect(deferred).toHaveLength(0);
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
    expect(unknown).toEqual({ ...known, email: 'nobody@example.com' });
  });

  it('hides a failed send, which would otherwise reveal that the address has an account', async () => {
    auth.signInWithOtp.mockResolvedValue({
      data: {},
      error: { status: 429, code: 'over_email_send_rate_limit' },
    });
    const state = await send(MAYA.email);
    await flushAfter();
    expect(state.error).toBeUndefined();
    expect(state.notice).toMatch(/If that email is registered/);
  });

  it('stops sending at an address limit, with the same answer as a normal request', async () => {
    data.claimAttempt.mockResolvedValue({ blocked: 'pair' });
    const state = await send(MAYA.email);
    expect(data.claimAttempt).toHaveBeenCalledWith(MAYA.email, 'send', expect.any(String));
    await flushAfter();
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
    expect(state).toMatchObject({ step: 'code', email: MAYA.email });
  });

  it('counts every request, registered or not', async () => {
    await send('nobody@example.com');
    expect(data.claimAttempt).toHaveBeenCalledWith(
      'nobody@example.com',
      'send',
      expect.any(String),
    );
  });

  it('rejects an address that isn’t one, without counting it', async () => {
    const state = await send('not-an-email');
    // The typed value comes back, so the field isn't wiped (React resets the form after an action).
    expect(state).toEqual({
      step: 'email',
      email: 'not-an-email',
      error: expect.stringMatching(/valid email/),
    });
    expect(data.claimAttempt).not.toHaveBeenCalled();
  });
});

describe('entering the code', () => {
  it('starts a session for the matching user and redirects to a safe next path (TASK-019 AC1)', async () => {
    const to = await redirectOf(verify(MAYA.email, '123 456', { next: '/balance' }));
    expect(auth.verifyOtp).toHaveBeenCalledWith({
      email: MAYA.email,
      token: '123456',
      type: 'email',
    });
    expect(data.createSession).toHaveBeenCalledWith(MAYA.id);
    expect(data.claimAttempt).toHaveBeenCalledWith(MAYA.email, 'verify', expect.any(String));
    expect(data.markAttemptSucceeded).toHaveBeenCalledWith('attempt-1');
    expect(jar.set).toHaveBeenCalledWith(
      'lt_session',
      TOKEN,
      expect.objectContaining({ httpOnly: true, sameSite: 'lax', path: '/', maxAge: 8 * 60 * 60 }),
    );
    expect(to).toBe('/balance');
  });

  it('never redirects off-site after sign-in', async () => {
    expect(await redirectOf(verify(MAYA.email, '123456', { next: '//evil.example' }))).toBe(
      '/dashboard',
    );
  });

  it('refuses a wrong or expired code, counts it, and starts no session', async () => {
    auth.verifyOtp.mockResolvedValue({ data: { user: null }, error: { status: 403 } });
    const state = await verify(MAYA.email, '000000');
    expect(state).toMatchObject({
      step: 'code',
      email: MAYA.email,
      error: expect.stringMatching(/wrong or has expired/),
    });
    // Claimed before Supabase was asked, and never marked as succeeded: it counts.
    expect(data.claimAttempt).toHaveBeenCalledBefore(auth.verifyOtp);
    expect(data.markAttemptSucceeded).not.toHaveBeenCalled();
    expect(data.createSession).not.toHaveBeenCalled();
    expect(jar.set).not.toHaveBeenCalled();
  });

  it('refuses an address with no account — even if Supabase accepts the code (TASK-019 AC2)', async () => {
    // Supabase is asked anyway, so an unknown address takes as long as a registered one.
    const state = await verify('nobody@example.com', '123456');
    expect(auth.verifyOtp).toHaveBeenCalled();
    expect(state.error).toMatch(/wrong or has expired/);
    expect(data.createSession).not.toHaveBeenCalled();
    expect(data.markAttemptSucceeded).not.toHaveBeenCalled();
  });

  it('refuses a verified identity whose email isn’t the one entered', async () => {
    auth.verifyOtp.mockResolvedValue({
      data: { user: { email: 'someone.else@example.com' } },
      error: null,
    });
    expect((await verify(MAYA.email, '123456')).error).toMatch(/wrong or has expired/);
    expect(data.createSession).not.toHaveBeenCalled();
  });

  it('locks after too many wrong codes — Supabase isn’t even asked', async () => {
    data.claimAttempt.mockResolvedValue({ blocked: 'pair' });
    const state = await verify(MAYA.email, '123456');
    expect(auth.verifyOtp).not.toHaveBeenCalled();
    expect(state.error).toMatch(/Too many wrong codes/);
    expect(data.createSession).not.toHaveBeenCalled();
  });

  it('asks again for a code that isn’t 6 digits, without counting it', async () => {
    const state = await verify(MAYA.email, '12ab');
    expect(state.error).toMatch(/6-digit code/);
    expect(data.claimAttempt).not.toHaveBeenCalled();
  });

  it('says so when the database is down, instead of crashing', async () => {
    data.claimAttempt.mockRejectedValue(new Error('connection refused'));
    const state = await verify(MAYA.email, '123456');
    expect(state.error).toMatch(/unavailable right now/);
    expect(jar.set).not.toHaveBeenCalled();
  });
});

describe('fails closed and stays quiet', () => {
  it('refuses to sign anyone in when Supabase Auth isn’t configured', async () => {
    configured.on = false;
    expect((await send(MAYA.email)).error).toMatch(/isn’t configured/);
    expect((await verify(MAYA.email, '123456')).error).toMatch(/isn’t configured/);
    expect(data.createSession).not.toHaveBeenCalled();
  });

  it('never logs an email address or a code', async () => {
    auth.signInWithOtp.mockResolvedValueOnce({ data: {}, error: { status: 429, code: 'limit' } });
    await send(MAYA.email);
    await flushAfter();
    auth.verifyOtp.mockResolvedValueOnce({ data: { user: null }, error: { status: 403 } });
    await verify(MAYA.email, '654321');
    await redirectOf(verify(MAYA.email, '123456'));
    const text = JSON.stringify(logged);
    expect(logged.length).toBeGreaterThan(0);
    expect(text).not.toContain(MAYA.email);
    expect(text).not.toMatch(/654321|123456/);
  });

  it('goes back to the email step on "Use a different email"', async () => {
    const state = await signIn({ step: 'code', email: MAYA.email }, form({ intent: 'restart' }));
    expect(state).toEqual({ step: 'email' });
  });
});

describe('signing out (TASK-019 AC4)', () => {
  it('revokes the session in the database, clears the cookie and goes to /login', async () => {
    jar.value = TOKEN;
    expect(await redirectOf(signOut())).toBe('/login');
    expect(data.revokeSession).toHaveBeenCalledWith(TOKEN);
    expect(jar.delete).toHaveBeenCalledWith('lt_session');
  });

  it('still clears the cookie when the database can’t be reached', async () => {
    jar.value = TOKEN;
    data.revokeSession.mockRejectedValue(new Error('connection refused'));
    expect(await redirectOf(signOut())).toBe('/login');
    expect(jar.delete).toHaveBeenCalledWith('lt_session');
  });
});

describe('TASK-027 — abuse limits by client', () => {
  it('passes a hashed client key — never the address — and a different network gets a different key', async () => {
    await send(MAYA.email);
    client.ip = '198.51.100.9';
    await send(MAYA.email);
    const [first, second] = data.claimAttempt.mock.calls.map((call) => call[2] as string);
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(first).not.toBe(second);
    expect(JSON.stringify(data.claimAttempt.mock.calls)).not.toContain('203.0.113.7');
  });

  it('your own repeated requests (pair limit) answer exactly like a normal one — codes did go out', async () => {
    const normal = await send('nobody@example.com');
    data.claimAttempt.mockResolvedValue({ blocked: 'pair' });
    expect(await send('nobody@example.com')).toEqual(normal);
  });

  it('the address ceiling says so honestly — the same for a registered and an unknown address', async () => {
    data.claimAttempt.mockResolvedValue({ blocked: 'address' });
    const registered = await send(MAYA.email);
    const unknown = await send('nobody@example.com');
    expect(registered).toEqual({
      step: 'email',
      email: MAYA.email,
      error: expect.stringMatching(/Too many code requests for this address/),
    });
    expect({ ...unknown, email: MAYA.email }).toEqual(registered); // nothing about accounts leaks
    await flushAfter();
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it('the per-client limit says it is about this network, and stays on the email step', async () => {
    data.claimAttempt.mockResolvedValue({ blocked: 'client' });
    const state = await send(MAYA.email);
    expect(state).toMatchObject({
      step: 'email',
      error: expect.stringMatching(/from this network/),
    });
    await flushAfter();
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it('the per-client limit on codes says the same; the address ceiling says too many wrong codes', async () => {
    data.claimAttempt.mockResolvedValueOnce({ blocked: 'client' });
    expect((await verify(MAYA.email, '123456')).error).toMatch(/from this network/);
    data.claimAttempt.mockResolvedValueOnce({ blocked: 'address' });
    expect((await verify(MAYA.email, '123456')).error).toMatch(/Too many wrong codes/);
    expect(auth.verifyOtp).not.toHaveBeenCalled();
  });

  it('AC4: reports each limit to Sentry by layer — never the address or the network', async () => {
    data.claimAttempt.mockResolvedValue({ blocked: 'address' });
    await send(MAYA.email);
    expect(captureMessage).toHaveBeenCalledWith(
      'Sign-in limit reached: address (send)',
      'warning',
      {
        source: 'sign-in',
      },
    );
    const reported = JSON.stringify([captureMessage.mock.calls, logged]);
    expect(reported).not.toContain(MAYA.email);
    expect(reported).not.toContain('203.0.113.7');
  });
});
