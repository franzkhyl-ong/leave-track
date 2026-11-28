// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Environment inference fails closed (code-review fix 3), and the Day 0 mock sign-in is gone
 * everywhere (TASK-019 AC3): the old `mock-role` cookie and the `ENABLE_MOCK_AUTH` flag grant
 * nothing in any environment.
 * lib/env caches its result, so each case re-imports modules after stubbing env.
 */

const cookieJar = vi.hoisted(() => ({
  values: {} as Record<string, string | undefined>,
  reads: 0,
}));
vi.mock('next/headers', () => ({
  cookies: async () => {
    cookieJar.reads += 1;
    return {
      get: (name: string) => {
        const value = cookieJar.values[name];
        return value ? { name, value } : undefined;
      },
    };
  },
}));

function setEnv(vars: Record<string, string>) {
  for (const key of ['APP_ENV', 'VERCEL_ENV', 'ENABLE_MOCK_AUTH']) vi.stubEnv(key, '');
  for (const [key, value] of Object.entries(vars)) vi.stubEnv(key, value);
  vi.resetModules();
}

const loadEnv = () => import('@/lib/env');

beforeEach(() => {
  cookieJar.values = {};
  cookieJar.reads = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('environment inference fails closed (review fix 3)', () => {
  it('treats a production Node build with no labels as production', async () => {
    setEnv({ NODE_ENV: 'production' });
    expect((await loadEnv()).getEnv().APP_ENV).toBe('production');
  });

  it('maps Vercel environments', async () => {
    setEnv({ NODE_ENV: 'production', VERCEL_ENV: 'preview' });
    expect((await loadEnv()).getEnv().APP_ENV).toBe('staging');
    setEnv({ NODE_ENV: 'production', VERCEL_ENV: 'production' });
    expect((await loadEnv()).getEnv().APP_ENV).toBe('production');
  });
});

describe('the mock sign-in is gone in every environment (TASK-019 AC3)', () => {
  const request = (path: string) => {
    const req = new NextRequest(new URL(path, 'http://localhost:3000'));
    req.cookies.set('mock-role', 'hr_admin');
    return req;
  };

  it.each(['development', 'staging', 'production'])(
    '%s: a mock-role cookie (even with ENABLE_MOCK_AUTH=true) is no session',
    async (appEnv) => {
      setEnv({ APP_ENV: appEnv, ENABLE_MOCK_AUTH: 'true' });
      cookieJar.values = { 'mock-role': 'hr_admin' };
      const { getSession } = await import('@/lib/auth/session');
      expect(await getSession()).toBeNull();

      const { proxy } = await import('@/proxy');
      const page = await proxy(request('/audit'));
      expect(new URL(page.headers.get('location') ?? '').pathname).toBe('/login');
      const api = await proxy(request('/api/audit/123'));
      expect(api.status).toBe(401);
      expect((await api.json()).error.code).toBe('UNAUTHORIZED');
    },
  );

  it('getSession() reads cookies before anything else (keeps pages dynamic)', async () => {
    // Regression: returning before cookies() let `next build` prerender every
    // authenticated page as static with a baked-in redirect to /login.
    setEnv({ APP_ENV: 'production' });
    const { getSession } = await import('@/lib/auth/session');
    await getSession();
    expect(cookieJar.reads).toBe(1);
  });
});
