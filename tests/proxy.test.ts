// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE } from '@/lib/auth/access';
import { AppError } from '@/lib/api/errors';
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

const { proxy } = await import('@/proxy');

function request(path: string, token?: string, cookieName = SESSION_COOKIE) {
  const req = new NextRequest(new URL(path, 'http://localhost:3000'));
  if (token) req.cookies.set(cookieName, token);
  return req;
}

beforeEach(() => {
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

  it('lets the accrual job through without a cookie (its handler checks CRON_SECRET), and nothing else under /api/jobs', async () => {
    const job = await proxy(request('/api/jobs/accrual'));
    expect(job.headers.get('x-middleware-next')).toBe('1');
    for (const path of ['/api/jobs/other', '/api/jobs/accrual-x']) {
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
