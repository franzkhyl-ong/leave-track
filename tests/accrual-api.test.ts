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
  caughtUp: [] as string[],
};

const runMonthlyAccrual = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/accrual', () => ({ runMonthlyAccrual }));
// The Sentry monitor and error tracker (TASK-023): spies, so each test sees what was sent.
const monitoring = vi.hoisted(() => ({
  checkIn: vi.fn(),
  captureMessage: vi.fn(),
  captureError: vi.fn(),
}));
vi.mock('@/lib/monitoring/sentry', () => monitoring);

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
  for (const spy of Object.values(monitoring)) spy.mockReset().mockResolvedValue(undefined);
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
    // No run, so no check-in (Sentry alerts on the missing one); the 503 itself is reported.
    expect(monitoring.checkIn).not.toHaveBeenCalled();
    expect(monitoring.captureError).toHaveBeenCalledOnce();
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
    // A rejected caller can't touch the monitor, and a 401 isn't an error to report.
    expect(monitoring.checkIn).not.toHaveBeenCalled();
    expect(monitoring.captureError).not.toHaveBeenCalled();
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
      // TASK-023 AC2: a successful run checks in "ok"; nothing to report.
      expect(monitoring.checkIn).toHaveBeenCalledOnce();
      expect(monitoring.checkIn).toHaveBeenCalledWith('ok', expect.any(Number));
      expect(monitoring.captureMessage).not.toHaveBeenCalled();
      expect(monitoring.captureError).not.toHaveBeenCalled();
    },
  );

  it('reports a catch-up of missed months as a warning (#38)', async () => {
    runMonthlyAccrual.mockResolvedValue({ ...RESULT, caughtUp: ['2026-10-01', '2026-11-01'] });
    const { GET } = await loadRoute({ APP_ENV: 'production', CRON_SECRET: SECRET });
    const response = await call(GET, { authorization: `Bearer ${SECRET}` });
    expect(response.status).toBe(200);
    expect((await response.json()).data.caughtUp).toEqual(['2026-10-01', '2026-11-01']);
    expect(monitoring.checkIn).toHaveBeenCalledWith('ok', expect.any(Number));
    expect(monitoring.captureMessage).toHaveBeenCalledWith(
      'Accrual caught up 2 missed month(s): 2026-10-01, 2026-11-01',
      'warning',
      { source: 'accrual', path: '/api/jobs/accrual' },
    );
  });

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
    // TASK-023 AC2: the monitor hears "error" (Sentry alerts at once) and the error is reported.
    expect(monitoring.checkIn).toHaveBeenCalledOnce();
    expect(monitoring.checkIn).toHaveBeenCalledWith('error', expect.any(Number));
    expect(monitoring.captureError).toHaveBeenCalledOnce();
  });
});
