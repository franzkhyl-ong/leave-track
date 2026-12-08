// @vitest-environment node
import { NextRequest } from 'next/server';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE } from '@/lib/auth/access';
import { AppError } from '@/lib/api/errors';
import { DatabaseUnavailableError, resetDatabaseAvailability } from '@/lib/db/availability';
import { findSessionByRole } from './support/fake-sessions';

/**
 * The route guard (proxy.ts). It looks the session cookie up through lib/data/sessions —
 * faked here (a cookie naming a role is that role's seeded user); the real lookup is covered
 * in tests/db/sessions.db.test.ts.
 */

const findSession = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/sessions', () => ({ findSession }));
const captureError = vi.hoisted(() => vi.fn());
vi.mock('@/lib/monitoring/sentry', () => ({ captureError }));

const { proxy, config } = await import('@/proxy');

function request(path: string, token?: string, cookieName = SESSION_COOKIE) {
  const req = new NextRequest(new URL(path, 'http://localhost:3000'));
  if (token) req.cookies.set(cookieName, token);
  return req;
}

beforeEach(() => {
  resetDatabaseAvailability();
  findSession.mockReset().mockImplementation(findSessionByRole);
  captureError.mockReset().mockResolvedValue(undefined);
});

describe('proxy route guard', () => {
  it('redirects unauthenticated page requests to login with a return path', async () => {
    const response = await proxy(request('/balance'));
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('next')).toBe('/balance');
    expect(findSession).not.toHaveBeenCalled();
  });

  it('returns a 401 in the standard error envelope for unauthenticated API calls', async () => {
    const response = await proxy(request('/api/leave-requests'));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
    });
  });

  it('lets the scheduled jobs through without a cookie (their handlers check CRON_SECRET), and nothing else under /api/jobs', async () => {
    for (const path of ['/api/jobs/accrual', '/api/jobs/prune']) {
      expect((await proxy(request(path))).headers.get('x-middleware-next')).toBe('1');
    }
    for (const path of ['/api/jobs/other', '/api/jobs/accrual-x', '/api/jobs/prune-x']) {
      const response = await proxy(request(path));
      expect(response.status).toBe(401);
      expect((await response.json()).error.code).toBe('UNAUTHORIZED');
    }
  });

  it('treats an unknown, expired or revoked session as signed out and clears the cookie', async () => {
    const response = await proxy(request('/dashboard', 'no-such-session'));
    expect(response.headers.get('location')).toContain('/login');
    expect(response.headers.get('set-cookie')).toContain(`${SESSION_COOKIE}=;`);
  });

  it('ignores the old mock-role cookie entirely (TASK-019 AC3)', async () => {
    const response = await proxy(request('/dashboard', 'hr_admin', 'mock-role'));
    expect(response.headers.get('location')).toContain('/login');
    expect(findSession).not.toHaveBeenCalled();
  });

  it('lets a signed-in user through to an allowed page', async () => {
    const response = await proxy(request('/dashboard', 'employee'));
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('takes the role from the session lookup, never from the cookie', async () => {
    // The cookie says nothing about the role: here the token "employee" belongs to an HR admin.
    findSession.mockImplementation(async () => findSessionByRole('hr_admin'));
    const response = await proxy(request('/audit', 'employee'));
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('sends a role to /forbidden for pages it cannot access', async () => {
    const response = await proxy(request('/approvals', 'employee'));
    expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/forbidden');
  });

  it('returns 403 for API routes a role cannot access', async () => {
    const response = await proxy(request('/api/audit/123', 'manager'));
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('FORBIDDEN');
  });

  it('keeps the health check public, without a session lookup', async () => {
    const response = await proxy(request('/api/health', 'employee'));
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(findSession).not.toHaveBeenCalled();
  });

  it('sends signed-in users away from the login page', async () => {
    const response = await proxy(request('/login', 'manager'));
    expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/dashboard');
  });

  it('shows the login page to someone whose session has ended, and drops the dead cookie', async () => {
    const response = await proxy(request('/login', 'no-such-session'));
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('set-cookie')).toContain(`${SESSION_COOKIE}=;`);
  });

  it('leaves a visitor with no cookie alone on the login page', async () => {
    const response = await proxy(request('/login'));
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(findSession).not.toHaveBeenCalled();
  });

  describe('when the database is down', () => {
    beforeEach(() => {
      findSession.mockRejectedValue(new AppError('SERVICE_UNAVAILABLE', 'Database down'));
    });

    it('answers an API call with a 503 envelope, not a 401 — and reports it (TASK-023)', async () => {
      const response = await proxy(request('/api/leave-requests?scope=mine', 'employee'));
      expect(response.status).toBe(503);
      expect((await response.json()).error.code).toBe('SERVICE_UNAVAILABLE');
      expect(captureError).toHaveBeenCalledOnce();
      expect(captureError).toHaveBeenCalledWith(expect.any(AppError), {
        source: 'proxy',
        path: '/api/leave-requests',
        method: 'GET',
      });
    });

    it('lets a page render its own error state instead of looping to /login', async () => {
      const response = await proxy(request('/dashboard', 'employee'));
      expect(response.headers.get('x-middleware-next')).toBe('1');
      // The page's render reports it (instrumentation.ts); once is enough.
      expect(captureError).not.toHaveBeenCalled();
    });
  });
});

describe('API request checks (TASK-028)', () => {
  function api(
    path: string,
    {
      method = 'POST',
      headers = {} as Record<string, string>,
      role = 'employee' as string | null,
    } = {},
  ) {
    const req = new NextRequest(new URL(path, 'http://localhost:3000'), {
      method,
      headers: { host: 'localhost:3000', ...headers },
    });
    if (role) req.cookies.set(SESSION_COOKIE, role);
    return proxy(req);
  }

  it('answers a method a route doesn’t accept with 405, the envelope and Allow', async () => {
    const response = await api('/api/leave-requests', { method: 'DELETE' });
    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET, POST');
    expect(await response.json()).toEqual({
      success: false,
      error: { code: 'METHOD_NOT_ALLOWED', message: 'This address doesn’t accept DELETE requests' },
    });
    expect(findSession).not.toHaveBeenCalled(); // refused before anything else
  });

  it('allows HEAD where GET is allowed, and refuses OPTIONS (no CORS)', async () => {
    expect((await api('/api/health', { method: 'HEAD', role: null })).status).not.toBe(405);
    expect((await api('/api/leave-requests', { method: 'OPTIONS' })).status).toBe(405);
  });

  it('refuses a query string over 2 KB', async () => {
    const response = await api(`/api/leave-requests?scope=mine&x=${'a'.repeat(2100)}`, {
      method: 'GET',
    });
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toBe('That address is too long');
  });

  it.each([
    ['an Origin from another site', { origin: 'https://evil.example' }],
    ['a sandboxed frame’s "null" origin', { origin: 'null' }],
    ['Sec-Fetch-Site: cross-site', { 'sec-fetch-site': 'cross-site' }],
  ])('refuses a write with %s — 403, before the session is even looked up', async (_, headers) => {
    const response = await api('/api/leave-requests', { headers });
    expect(response.status).toBe(403);
    expect((await response.json()).error).toEqual({
      code: 'FORBIDDEN',
      message: 'Cross-site requests aren’t allowed',
    });
    expect(findSession).not.toHaveBeenCalled();
  });

  it.each([
    ['its own origin', { origin: 'http://localhost:3000' }],
    [
      'the host Vercel forwarded',
      { origin: 'https://leave-track.vercel.app', 'x-forwarded-host': 'leave-track.vercel.app' },
    ],
    [
      'same-origin fetch metadata',
      { origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin' },
    ],
    ['no Origin at all (a script, not a browser)', {}],
  ])('lets a write through with %s', async (_, headers) => {
    const response = await api('/api/leave-requests', { headers });
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('never applies the origin check to reads, or to the cron route (Bearer secret)', async () => {
    const foreign = { origin: 'https://evil.example' };
    expect((await api('/api/leave-requests', { method: 'GET', headers: foreign })).status).not.toBe(
      403,
    );
    expect((await api('/api/jobs/accrual', { headers: foreign, role: null })).status).not.toBe(403);
  });
});

describe('browser error reports (TASK-032)', () => {
  function report(headers: Record<string, string> = {}, method = 'POST') {
    return proxy(
      new NextRequest(new URL('/api/client-errors', 'http://localhost:3000'), {
        method,
        headers: { host: 'localhost:3000', ...headers },
      }),
    );
  }

  it('lets a same-origin report through without a session — from the sign-in page too', async () => {
    const response = await report({
      origin: 'http://localhost:3000',
      'sec-fetch-site': 'same-origin',
    });
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(findSession).not.toHaveBeenCalled();
  });

  it('refuses a report from another site (403) and any method but POST (405)', async () => {
    expect((await report({ origin: 'https://evil.example' })).status).toBe(403);
    expect((await report({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    const get = await report({}, 'GET');
    expect(get.status).toBe(405);
    expect(get.headers.get('allow')).toBe('POST');
  });
});

describe('signing out', () => {
  function signOut(headers: Record<string, string> = {}, method = 'POST') {
    return proxy(
      new NextRequest(new URL('/api/auth/sign-out', 'http://localhost:3000'), {
        method,
        headers: { host: 'localhost:3000', ...headers },
      }),
    );
  }

  it('reaches the route with no session — never redirected (the Sentry "unexpected response")', async () => {
    const response = await signOut({
      origin: 'http://localhost:3000',
      'sec-fetch-site': 'same-origin',
    });
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('location')).toBeNull();
  });

  it('refuses another site (403) and any method but POST (405)', async () => {
    expect((await signOut({ origin: 'https://evil.example' })).status).toBe(403);
    expect((await signOut({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
    expect((await signOut({}, 'GET')).status).toBe(405);
  });
});

describe('the proxy matcher (TASK-028 code review)', () => {
  it.each(['/api/audit/x.png', '/api/leave-requests/a.svg/decision', '/api/health', '/dashboard'])(
    'runs the proxy for %s',
    (url) => {
      expect(unstable_doesMiddlewareMatch({ config, url })).toBe(true);
    },
  );

  it.each(['/_next/static/chunk.js', '/icon.svg', '/images/logo.png'])('skips %s', (url) => {
    expect(unstable_doesMiddlewareMatch({ config, url })).toBe(false);
  });
});

describe('Content-Security-Policy (TASK-029)', () => {
  const nonceOf = (csp: string | null) => /'nonce-([^']+)'/.exec(csp ?? '')?.[1];

  it('gives a page a fresh nonce, and hands the same policy to Next’s renderer', async () => {
    const response = await proxy(request('/dashboard', 'employee'));
    expect(response.headers.get('x-middleware-next')).toBe('1');
    const csp = response.headers.get('content-security-policy');
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
    // NextResponse.next({ request: { headers } }) passes these on to the render.
    expect(response.headers.get('x-middleware-request-content-security-policy')).toBe(csp);
    expect(response.headers.get('x-middleware-request-x-nonce')).toBe(nonceOf(csp));
  });

  it('never reuses a nonce', async () => {
    const first = await proxy(request('/login'));
    const second = await proxy(request('/login'));
    expect(nonceOf(first.headers.get('content-security-policy'))).toBeDefined();
    expect(nonceOf(first.headers.get('content-security-policy'))).not.toBe(
      nonceOf(second.headers.get('content-security-policy')),
    );
  });

  it.each([
    ['a redirect to sign in', '/balance', undefined],
    ['a redirect to /forbidden', '/audit', 'employee'],
    ['a public page', '/forbidden', undefined],
    ['the sign-in page dropping an ended session', '/login', 'no-such-session'],
  ])('sends a page policy on %s', async (_, path, token) => {
    const response = await proxy(request(path, token));
    expect(response.headers.get('content-security-policy')).toMatch(/'nonce-/);
  });

  it('sends a policy when the database is down: the page keeps its nonce, the API 503 the JSON one', async () => {
    findSession.mockRejectedValue(new AppError('SERVICE_UNAVAILABLE', 'Database down'));
    const page = await proxy(request('/dashboard', 'employee'));
    const csp = page.headers.get('content-security-policy');
    expect(page.headers.get('x-middleware-request-x-nonce')).toBe(nonceOf(csp));
    const api = await proxy(request('/api/leave-requests', 'employee'));
    expect(api.status).toBe(503);
    expect(api.headers.get('content-security-policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
  });

  it('ignores a nonce or policy the client sends', async () => {
    const req = new NextRequest(new URL('/dashboard', 'http://localhost:3000'), {
      headers: { 'x-nonce': 'chosen', 'content-security-policy': "script-src 'unsafe-inline'" },
    });
    req.cookies.set(SESSION_COOKIE, 'employee');
    const response = await proxy(req);
    const csp = response.headers.get('content-security-policy');
    expect(response.headers.get('x-middleware-request-x-nonce')).not.toBe('chosen');
    expect(response.headers.get('x-middleware-request-x-nonce')).toBe(nonceOf(csp));
    expect(response.headers.get('x-middleware-request-content-security-policy')).toBe(csp);
  });

  it.each([
    ['a 200', '/api/leave-requests', 'employee', 'GET'],
    ['a 401', '/api/leave-requests', undefined, 'GET'],
    ['a 403', '/api/audit/x', 'employee', 'GET'],
    ['a 405', '/api/leave-requests', 'employee', 'DELETE'],
  ])('sends the strict JSON policy on an API %s, with no nonce', async (_, path, token, method) => {
    const req = new NextRequest(new URL(path, 'http://localhost:3000'), { method });
    if (token) req.cookies.set(SESSION_COOKIE, token);
    const response = await proxy(req);
    expect(response.headers.get('content-security-policy')).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    expect(response.headers.get('x-middleware-request-x-nonce')).toBeNull();
  });

  it('still checks the session on a prefetch', async () => {
    const req = new NextRequest(new URL('/balance', 'http://localhost:3000'), {
      headers: { 'next-router-prefetch': '1' },
    });
    const response = await proxy(req);
    expect(response.status).toBe(307);
    expect(response.headers.get('content-security-policy')).toMatch(/'nonce-/);
  });
});

describe('a database outage (TASK-030)', () => {
  const pooler = () =>
    Object.assign(new Error('(ENOTFOUND) tenant/user leavetrack_app.ref not found'), {
      code: 'XX000',
      severity_local: 'FATAL',
    });

  beforeEach(() => {
    findSession.mockRejectedValue(pooler());
  });

  it('shows a page the "temporarily unavailable" page, keeping its address, nonce and CSP (#30)', async () => {
    const response = await proxy(request('/requests?status=pending', 'employee'));
    const rewrite = new URL(response.headers.get('x-middleware-rewrite') ?? '', 'http://x');
    expect(rewrite.pathname).toBe('/unavailable');
    const csp = response.headers.get('content-security-policy');
    expect(csp).toMatch(/'nonce-/);
    expect(response.headers.get('x-middleware-request-content-security-policy')).toBe(csp);
    expect(response.headers.get('retry-after')).toBe('30');
    expect(response.headers.get('cache-control')).toBe('no-store');
    // The outage page needs no database, so the proxy reports it — as the outage.
    expect(captureError).toHaveBeenCalledOnce();
    expect(captureError.mock.calls[0]![0]).toBeInstanceOf(DatabaseUnavailableError);
  });

  it('answers an API call with a 503 envelope and Retry-After (#18)', async () => {
    const response = await proxy(request('/api/leave-requests', 'employee'));
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('30');
    const body = await response.json();
    expect(body.error).toEqual({
      code: 'SERVICE_UNAVAILABLE',
      message: 'LeaveTrack is temporarily unavailable. Try again in a moment.',
    });
    expect(JSON.stringify(body)).not.toMatch(/tenant|leavetrack_app/);
  });

  it('leaves /login alone — sign-in says it is unavailable itself', async () => {
    const response = await proxy(request('/login', 'employee'));
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
  });

  it('fails fast once the database is known down', async () => {
    findSession.mockRejectedValueOnce(pooler()).mockRejectedValue(new DatabaseUnavailableError());
    await proxy(request('/dashboard', 'employee'));
    const second = await proxy(request('/balance', 'employee'));
    expect(new URL(second.headers.get('x-middleware-rewrite') ?? '', 'http://x').pathname).toBe(
      '/unavailable',
    );
  });

  it('keeps any other lookup failure on the page’s own error handling', async () => {
    findSession.mockRejectedValue(new Error('relation "sessions" does not exist'));
    const response = await proxy(request('/dashboard', 'employee'));
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
  });

  it('sends a direct visit to /unavailable home — it is only shown through the rewrite', async () => {
    findSession.mockImplementation(findSessionByRole);
    const response = await proxy(request('/unavailable', 'employee'));
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/dashboard');
  });
});
