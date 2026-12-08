// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { logger } from '@/lib/logger';
import { USER_IDS } from '@/lib/mock/fixtures';

/**
 * GET and POST /api/ops/demo-accrual (TASK-052) at the HTTP boundary: the DEMO_TOOLS switch, the
 * session, HR only, the limit and the body. What a preview lists and what a run adds is
 * tests/db/early-accrual; here the data functions are stubs that record what they were asked.
 */

const cookieJar = vi.hoisted(() => ({ role: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'lt_session' && cookieJar.role ? { name, value: cookieJar.role } : undefined,
  }),
}));
vi.mock('@/lib/data/sessions', async () => ({
  findSession: (await import('./support/fake-sessions')).findSessionByRole,
}));
const flag = vi.hoisted(() => ({ on: true }));
vi.mock('@/lib/env', async (original) => ({
  ...(await original<object>()),
  demoToolsOn: () => flag.on,
}));
const accrual = vi.hoisted(() => ({
  previewAccrual: vi.fn(),
  runEarlyAccrual: vi.fn(),
  nextAccrualPeriod: vi.fn(() => '2027-01-01'),
}));
vi.mock('@/lib/data/accrual', () => accrual);
const claimApiRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/rate-limits', () => ({ claimApiRequest }));

const { GET, POST } = await import('@/app/api/ops/demo-accrual/route');

const URL = 'http://localhost:3000/api/ops/demo-accrual';
const get = () => GET(new NextRequest(URL), { params: Promise.resolve({}) });
const post = (body = '{}', contentType = 'application/json') =>
  POST(new NextRequest(URL, { method: 'POST', headers: { 'content-type': contentType }, body }), {
    params: Promise.resolve({}),
  });

const PREVIEW = { period: '2027-01-01', claimed: false, catchUp: [], rows: [] };
const RESULT = { period: '2027-01-01', accrued: true, balancesUpdated: 24, caughtUp: [] };

beforeEach(() => {
  flag.on = true;
  cookieJar.role = 'hr_admin';
  accrual.previewAccrual.mockReset().mockResolvedValue(PREVIEW);
  accrual.runEarlyAccrual.mockReset().mockResolvedValue(RESULT);
  claimApiRequest.mockReset().mockResolvedValue(undefined);
  vi.spyOn(logger, 'info').mockImplementation(() => undefined);
});

describe('/api/ops/demo-accrual', () => {
  it.each([['hr_admin'], ['manager'], ['employee'], [undefined]])(
    'is a 404 for %s when DEMO_TOOLS is off — before anything is read or claimed (AC1)',
    async (role) => {
      flag.on = false;
      cookieJar.role = role;
      for (const response of [await get(), await post()]) {
        expect(response.status).toBe(404);
        expect((await response.json()).error.code).toBe('NOT_FOUND');
      }
      expect(claimApiRequest).not.toHaveBeenCalled();
      expect(accrual.previewAccrual).not.toHaveBeenCalled();
      expect(accrual.runEarlyAccrual).not.toHaveBeenCalled();
    },
  );

  it('401 without a session', async () => {
    cookieJar.role = undefined;
    expect((await get()).status).toBe(401);
    expect((await post()).status).toBe(401);
    expect(accrual.runEarlyAccrual).not.toHaveBeenCalled();
  });

  it.each([['manager'], ['employee']])('403 for a %s — HR only (AC4)', async (role) => {
    cookieJar.role = role;
    for (const response of [await get(), await post()]) {
      expect(response.status).toBe(403);
      expect((await response.json()).error.code).toBe('FORBIDDEN');
    }
    expect(claimApiRequest).not.toHaveBeenCalled();
    expect(accrual.runEarlyAccrual).not.toHaveBeenCalled();
  });

  it('GET previews next month and writes nothing (AC2)', async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ success: true, data: PREVIEW });
    expect(accrual.previewAccrual).toHaveBeenCalledWith('2027-01-01');
    expect(accrual.runEarlyAccrual).not.toHaveBeenCalled();
    expect(claimApiRequest).not.toHaveBeenCalled();
  });

  it('POST claims the limit as the session user, then runs the real job (AC3, AC4)', async () => {
    const response = await post();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: RESULT });
    expect(claimApiRequest).toHaveBeenCalledWith(USER_IDS.priya, 'demo_accrual');
    expect(accrual.runEarlyAccrual).toHaveBeenCalledTimes(1);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ userId: USER_IDS.priya, period: '2027-01-01', accrued: true }),
      'accrual.early_run',
    );
  });

  it('429 over the limit, with Retry-After, before running (AC4)', async () => {
    claimApiRequest.mockRejectedValue(
      new AppError('RATE_LIMITED', 'Too many — try again in 40 minutes.', {
        retryAfterSeconds: 2400,
      }),
    );
    const response = await post();
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('2400');
    expect(accrual.runEarlyAccrual).not.toHaveBeenCalled();
  });

  it('refuses a body that isn’t an empty JSON object, before running', async () => {
    expect((await post('{"month":"2027-06-01"}')).status).toBe(400);
    expect((await post('month=2027-06', 'application/x-www-form-urlencoded')).status).toBe(400);
    expect((await post(`{"pad":"${'x'.repeat(20_000)}"}`)).status).toBe(413);
    expect(accrual.runEarlyAccrual).not.toHaveBeenCalled();
  });
});
