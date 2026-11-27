// @vitest-environment node
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { SESSION_COOKIE } from '@/lib/auth/access';
import { proxy } from '@/proxy';

function request(path: string, role?: string) {
  const req = new NextRequest(new URL(path, 'http://localhost:3000'));
  if (role) req.cookies.set(SESSION_COOKIE, role);
  return req;
}

describe('proxy route guard', () => {
  it('redirects unauthenticated page requests to login with a return path', () => {
    const response = proxy(request('/balance'));
    expect(response.status).toBe(307);
    const location = new URL(response.headers.get('location') ?? '');
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('next')).toBe('/balance');
  });

  it('returns a 401 in the standard error envelope for unauthenticated API calls', async () => {
    const response = proxy(request('/api/leave-requests'));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
    });
  });

  it('lets the accrual job through without a cookie (its handler checks CRON_SECRET), and nothing else under /api/jobs', async () => {
    const job = proxy(request('/api/jobs/accrual'));
    expect(job.headers.get('x-middleware-next')).toBe('1');
    for (const path of ['/api/jobs/other', '/api/jobs/accrual-x']) {
      const response = proxy(request(path));
      expect(response.status).toBe(401);
      expect((await response.json()).error.code).toBe('UNAUTHORIZED');
    }
  });

  it('treats an unknown cookie value as signed out and clears it', () => {
    const response = proxy(request('/dashboard', 'superuser'));
    expect(response.headers.get('location')).toContain('/login');
    expect(response.headers.get('set-cookie')).toContain(`${SESSION_COOKIE}=;`);
  });

  it('lets a signed-in user through to an allowed page', () => {
    const response = proxy(request('/dashboard', 'employee'));
    expect(response.headers.get('x-middleware-next')).toBe('1');
  });

  it('sends a role to /forbidden for pages it cannot access', () => {
    const response = proxy(request('/approvals', 'employee'));
    expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/forbidden');
  });

  it('returns 403 for API routes a role cannot access', async () => {
    const response = proxy(request('/api/audit/123', 'manager'));
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('FORBIDDEN');
  });

  it('keeps the health check public', () => {
    expect(proxy(request('/api/health')).headers.get('x-middleware-next')).toBe('1');
  });

  it('sends signed-in users away from the login page', () => {
    const response = proxy(request('/login', 'manager'));
    expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/dashboard');
  });
});
