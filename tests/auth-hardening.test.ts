// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Code-review fixes 1 and 3: mock auth can never be issued OR honoured in
 * production, and an unlabelled production build fails closed.
 * lib/env caches its result, so each case re-imports modules after stubbing env.
 */

const cookieJar = vi.hoisted(() => ({ role: undefined as string | undefined, reads: 0 }));
vi.mock('next/headers', () => ({
  cookies: async () => {
    cookieJar.reads += 1;
    return {
      get: (name: string) =>
        name === 'mock-role' && cookieJar.role ? { name, value: cookieJar.role } : undefined,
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
  cookieJar.role = undefined;
  cookieJar.reads = 0;
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('environment inference fails closed (review fix 3)', () => {
  it('treats a production Node build with no labels as production', async () => {
    setEnv({ NODE_ENV: 'production' });
    const { getEnv, isMockAuthEnabled } = await loadEnv();
    expect(getEnv().APP_ENV).toBe('production');
    expect(isMockAuthEnabled()).toBe(false);
  });

  it('maps Vercel environments', async () => {
    setEnv({ NODE_ENV: 'production', VERCEL_ENV: 'preview' });
    expect((await loadEnv()).getEnv().APP_ENV).toBe('staging');
    setEnv({ NODE_ENV: 'production', VERCEL_ENV: 'production' });
    expect((await loadEnv()).getEnv().APP_ENV).toBe('production');
  });

  it('enables mock auth by default only in development', async () => {
    setEnv({ NODE_ENV: 'development' });
    expect((await loadEnv()).isMockAuthEnabled()).toBe(true);
    setEnv({ APP_ENV: 'staging' });
    expect((await loadEnv()).isMockAuthEnabled()).toBe(false);
    setEnv({ APP_ENV: 'staging', ENABLE_MOCK_AUTH: 'true' });
    expect((await loadEnv()).isMockAuthEnabled()).toBe(true);
  });

  it('can never be enabled in production, even with ENABLE_MOCK_AUTH=true', async () => {
    setEnv({ APP_ENV: 'production', ENABLE_MOCK_AUTH: 'true' });
    expect((await loadEnv()).isMockAuthEnabled()).toBe(false);
  });

  it('lets a local production build opt back in with APP_ENV=development', async () => {
    setEnv({ NODE_ENV: 'production', APP_ENV: 'development' });
    expect((await loadEnv()).isMockAuthEnabled()).toBe(true);
  });
});

describe('forged mock-role cookie is ignored when mock auth is off (review fix 1)', () => {
  const request = (path: string, role: string) => {
    const req = new NextRequest(new URL(path, 'http://localhost:3000'));
    req.cookies.set('mock-role', role);
    return req;
  };

  it('getSession() returns null in production despite a valid-looking cookie', async () => {
    setEnv({ APP_ENV: 'production' });
    cookieJar.role = 'hr_admin';
    const { getSession } = await import('@/lib/auth/session');
    expect(await getSession()).toBeNull();
  });

  it('getSession() reads cookies even when mock auth is off (keeps pages dynamic)', async () => {
    // Regression: returning before cookies() let `next build` prerender every
    // authenticated page as static with a baked-in redirect to /login.
    setEnv({ APP_ENV: 'production' });
    const { getSession } = await import('@/lib/auth/session');
    await getSession();
    expect(cookieJar.reads).toBe(1);
  });

  it('getSession() still works in development', async () => {
    setEnv({ APP_ENV: 'development' });
    cookieJar.role = 'hr_admin';
    const { getSession } = await import('@/lib/auth/session');
    expect((await getSession())?.role).toBe('hr_admin');
  });

  it('proxy treats the cookie as signed out on pages and clears it', async () => {
    setEnv({ APP_ENV: 'production' });
    const { proxy } = await import('@/proxy');
    const response = proxy(request('/audit', 'hr_admin'));
    expect(new URL(response.headers.get('location') ?? '').pathname).toBe('/login');
    expect(response.headers.get('set-cookie')).toContain('mock-role=;');
  });

  it('proxy returns 401 for API calls carrying a forged cookie', async () => {
    setEnv({ APP_ENV: 'production' });
    const { proxy } = await import('@/proxy');
    const response = proxy(request('/api/audit/123', 'hr_admin'));
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe('UNAUTHORIZED');
  });
});
