// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * GET/POST /api/jobs/accrual (TASK-017) at the HTTP boundary: the CRON_SECRET check and the
 * envelopes. The accrual itself is covered against Postgres in tests/db/accrual.db.test.ts;
 * here the data layer is a spy, so "nothing ran" means "never called".
 * lib/env caches its result, so each case re-imports the route after stubbing env.
 */

const SECRET = 'test-cron-secret-0123456789';
const RESULT = {
  period: '2026-12-01',
  accrued: true,
  balancesUpdated: 20,
  previousPeriodMissing: false,
};

const runMonthlyAccrual = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/accrual', () => ({ runMonthlyAccrual }));

async function loadRoute(env: Record<string, string>) {
  vi.stubEnv('CRON_SECRET', '');
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  vi.resetModules();
  return import('@/app/api/jobs/accrual/route');
}

function call(
  handler: (
    request: NextRequest,
    context: { params: Promise<Record<string, never>> },
  ) => Promise<Response>,
  headers: Record<string, string> = {},
  method = 'GET',
) {
  const request = new NextRequest('http://localhost:3000/api/jobs/accrual', { method, headers });
  return handler(request, { params: Promise.resolve({}) });
}

beforeEach(() => {
  runMonthlyAccrual.mockReset().mockResolvedValue(RESULT);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('/api/jobs/accrual', () => {
  it('returns 503 and runs nothing when CRON_SECRET is not configured — whatever the caller sends', async () => {
    const { GET } = await loadRoute({ APP_ENV: 'production' });
    const response = await call(GET, { authorization: 'Bearer ' });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      success: false,
      error: { code: 'SERVICE_UNAVAILABLE', message: 'Accrual job is not configured' },
    });
    expect(runMonthlyAccrual).not.toHaveBeenCalled();
  });

  it.each([
    ['no Authorization header', {}],
    ['a wrong secret', { authorization: 'Bearer test-cron-secret-0123456780' }],
    ['a secret of a different length', { authorization: `Bearer ${SECRET}x` }],
    ['the bare secret, without "Bearer"', { authorization: SECRET }],
    ['another scheme', { authorization: `Basic ${SECRET}` }],
    ['an HR session cookie and no token', { cookie: 'lt_session=hr_admin' }],
  ])('returns 401 for %s and runs nothing', async (_, headers) => {
    const { GET, POST } = await loadRoute({ APP_ENV: 'development', CRON_SECRET: SECRET });
    for (const handler of [GET, POST]) {
      const response = await call(handler, headers, handler === POST ? 'POST' : 'GET');
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
      });
    }
    expect(runMonthlyAccrual).not.toHaveBeenCalled();
  });

  it.each(['GET', 'POST'] as const)(
    '%s with the secret runs the job and returns its result, uncached',
    async (method) => {
      const route = await loadRoute({ APP_ENV: 'production', CRON_SECRET: SECRET });
      const response = await call(route[method], { authorization: `Bearer ${SECRET}` }, method);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({ success: true, data: RESULT });
      expect(runMonthlyAccrual).toHaveBeenCalledTimes(1);
    },
  );

  it('answers a month already accrued with 200 and accrued: false, so the scheduler never retries', async () => {
    runMonthlyAccrual.mockResolvedValue({ ...RESULT, accrued: false, balancesUpdated: 0 });
    const { GET } = await loadRoute({ APP_ENV: 'production', CRON_SECRET: SECRET });
    const response = await call(GET, { authorization: `Bearer ${SECRET}` });
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ accrued: false, balancesUpdated: 0 });
  });

  it('hides a failed run behind the standard 500 envelope', async () => {
    runMonthlyAccrual.mockRejectedValue(new Error('numeric field overflow'));
    const { POST } = await loadRoute({ APP_ENV: 'production', CRON_SECRET: SECRET });
    const response = await call(POST, { authorization: `Bearer ${SECRET}` }, 'POST');
    expect(response.status).toBe(500);
    expect((await response.json()).error).toEqual({
      code: 'INTERNAL',
      message: 'Something went wrong. Please try again.',
    });
  });
});
