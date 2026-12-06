// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDatabaseAvailability } from '@/lib/db/availability';

/**
 * GET/POST /api/jobs/prune (TASK-031 AC3) at the HTTP boundary: protected like the accrual job,
 * and a failed run is reported to Sentry (it has no cron monitor — the free plan's one is
 * accrual's, and the route never checks in). The pruning itself is
 * covered against Postgres in tests/db/prune.db.test.ts; here the data layer is a spy, so
 * "nothing ran" means "never called". lib/env caches its result, so each case re-imports the
 * route after stubbing env.
 */

const SECRET = 'test-cron-secret-0123456789';
const RESULT = { sessions: 4, signInAttempts: 120, apiRateLimits: 9 };

const pruneStaleRows = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/prune', () => ({ pruneStaleRows }));
const monitoring = vi.hoisted(() => ({
  checkIn: vi.fn(),
  captureError: vi.fn(),
}));
vi.mock('@/lib/monitoring/sentry', () => monitoring);

async function loadRoute(env: Record<string, string>) {
  vi.stubEnv('CRON_SECRET', '');
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  vi.resetModules();
  return import('@/app/api/jobs/prune/route');
}

function call(
  handler: (
    request: NextRequest,
    context: { params: Promise<Record<string, never>> },
  ) => Promise<Response>,
  headers: Record<string, string> = {},
  method = 'GET',
) {
  const request = new NextRequest('http://localhost:3000/api/jobs/prune', { method, headers });
  return handler(request, { params: Promise.resolve({}) });
}

beforeEach(() => {
  pruneStaleRows.mockReset().mockResolvedValue(RESULT);
  for (const spy of [monitoring.checkIn, monitoring.captureError]) {
    spy.mockReset().mockResolvedValue(undefined);
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetDatabaseAvailability();
});

describe('/api/jobs/prune', () => {
  it('returns 503 and deletes nothing when CRON_SECRET is not configured — whatever the caller sends', async () => {
    const { GET } = await loadRoute({ APP_ENV: 'production' });
    const response = await call(GET, { authorization: 'Bearer ' });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      success: false,
      error: { code: 'SERVICE_UNAVAILABLE', message: 'Prune job is not configured' },
    });
    expect(pruneStaleRows).not.toHaveBeenCalled();
    expect(monitoring.captureError).toHaveBeenCalledOnce(); // the 503 is reported
    expect(monitoring.checkIn).not.toHaveBeenCalled();
  });

  it.each([
    ['no Authorization header', {}],
    ['a wrong secret', { authorization: 'Bearer test-cron-secret-0123456780' }],
    ['a secret of a different length', { authorization: `Bearer ${SECRET}x` }],
    ['the bare secret, without "Bearer"', { authorization: SECRET }],
    ['an HR session cookie and no token', { cookie: 'lt_session=hr_admin' }],
  ])('returns 401 for %s and deletes nothing', async (_, headers) => {
    const { GET, POST } = await loadRoute({ APP_ENV: 'development', CRON_SECRET: SECRET });
    for (const handler of [GET, POST]) {
      const response = await call(handler, headers, handler === POST ? 'POST' : 'GET');
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
      });
    }
    expect(pruneStaleRows).not.toHaveBeenCalled();
    expect(monitoring.captureError).not.toHaveBeenCalled(); // a 401 isn't an error to report
  });

  it.each(['GET', 'POST'] as const)(
    '%s with the secret prunes and returns the counts, uncached',
    async (method) => {
      const route = await loadRoute({ APP_ENV: 'production', CRON_SECRET: SECRET });
      const response = await call(route[method], { authorization: `Bearer ${SECRET}` }, method);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({ success: true, data: RESULT });
      expect(pruneStaleRows).toHaveBeenCalledTimes(1);
      expect(monitoring.captureError).not.toHaveBeenCalled();
      // The free plan's one cron monitor is accrual's: the prune job never checks in.
      expect(monitoring.checkIn).not.toHaveBeenCalled();
    },
  );

  it('hides a failed run behind the standard 500 envelope, and reports it', async () => {
    pruneStaleRows.mockRejectedValue(new Error('canceling statement due to lock timeout'));
    const { POST } = await loadRoute({ APP_ENV: 'production', CRON_SECRET: SECRET });
    const response = await call(POST, { authorization: `Bearer ${SECRET}` }, 'POST');
    expect(response.status).toBe(500);
    expect((await response.json()).error).toEqual({
      code: 'INTERNAL',
      message: 'Something went wrong. Please try again.',
    });
    expect(monitoring.captureError).toHaveBeenCalledOnce();
    expect(monitoring.checkIn).not.toHaveBeenCalled();
  });

  it('answers a database outage with 503 and Retry-After, and reports it (TASK-030)', async () => {
    pruneStaleRows.mockRejectedValue(
      Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:6543'), { code: 'ECONNREFUSED' }),
    );
    const { GET } = await loadRoute({ APP_ENV: 'production', CRON_SECRET: SECRET });
    const response = await call(GET, { authorization: `Bearer ${SECRET}` });
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('30');
    expect((await response.json()).error.code).toBe('SERVICE_UNAVAILABLE');
    expect(monitoring.captureError).toHaveBeenCalledOnce();
    expect(monitoring.checkIn).not.toHaveBeenCalled();
  });
});
