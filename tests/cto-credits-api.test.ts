// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { canAccess } from '@/lib/auth/access';
import { USER_IDS } from '@/lib/mock/fixtures';

/**
 * POST /api/cto-credits (TASK-046) at the HTTP boundary: session, limit, body, and that the granter
 * comes from the session. Who may be credited is SQL (tests/db/cto-grants); here it is a stub.
 * The person credited is emailed once it's saved (TASK-049), never after a refusal.
 */

const cookieJar = vi.hoisted(() => ({ role: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'lt_session' && cookieJar.role ? { name, value: cookieJar.role } : undefined,
  }),
}));
const grantCtoCredit = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/cto', () => ({ grantCtoCredit }));
const claimApiRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/rate-limits', () => ({ claimApiRequest }));
const notifyCtoCredited = vi.hoisted(() => vi.fn());
vi.mock('@/lib/notifications', () => ({ notifyCtoCredited }));
vi.mock('@/lib/data/sessions', async () => ({
  findSession: (await import('./support/fake-sessions')).findSessionByRole,
}));
const { POST } = await import('@/app/api/cto-credits/route');

const valid = {
  userId: USER_IDS.maya,
  days: 1.5,
  workedOn: '2026-12-05',
  reason: 'Saturday cutover',
};
const post = (body: unknown) =>
  POST(
    new NextRequest('http://localhost:3000/api/cto-credits', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({}) },
  );

beforeEach(() => {
  cookieJar.role = 'manager';
  grantCtoCredit.mockReset().mockResolvedValue({
    creditId: 'c1',
    userId: USER_IDS.maya,
    name: 'Maya Santos',
    days: 1.5,
    workedOn: '2026-12-05',
    expiresOn: '2027-03-05',
  });
  claimApiRequest.mockReset().mockResolvedValue(undefined);
  notifyCtoCredited.mockReset().mockResolvedValue(undefined);
});

describe('POST /api/cto-credits', () => {
  it('only approvers reach it: the route rule refuses employees before the handler', () => {
    expect(canAccess('/api/cto-credits', 'employee')).toBe(false);
    expect(canAccess('/api/cto-credits', 'manager')).toBe(true);
    expect(canAccess('/api/cto-credits', 'hr_admin')).toBe(true);
  });

  it('401 without a session, before the limit or any write', async () => {
    cookieJar.role = undefined;
    expect((await post(valid)).status).toBe(401);
    expect(claimApiRequest).not.toHaveBeenCalled();
    expect(grantCtoCredit).not.toHaveBeenCalled();
  });

  it('429 over the limit, before reading the body', async () => {
    claimApiRequest.mockRejectedValue(
      new AppError('RATE_LIMITED', 'Too many — try again later.', { retryAfterSeconds: 600 }),
    );
    const response = await post(valid);
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('600');
    expect(claimApiRequest).toHaveBeenCalledWith(USER_IDS.daniel, 'cto_grant');
    expect(grantCtoCredit).not.toHaveBeenCalled();
    expect(notifyCtoCredited).not.toHaveBeenCalled();
  });

  it.each<[Record<string, unknown>, string]>([
    [{ ...valid, days: 0.25 }, 'a quarter day'],
    [{ ...valid, days: 1.25 }, 'not a half-day step'],
    [{ ...valid, days: 0 }, 'zero days'],
    [{ ...valid, days: 11 }, 'more than 10 days'],
    [{ ...valid, workedOn: '7 Dec' }, 'a date that isn’t one'],
    [{ ...valid, reason: '   ' }, 'no reason'],
    [{ ...valid, userId: 'maya' }, 'a person id that isn’t one'],
    [
      { ...valid, grantedBy: USER_IDS.priya },
      'an unknown field (the granter comes from the session)',
    ],
  ])('400 for %s (%s), writing nothing', async (body) => {
    const response = await post(body);
    expect(response.status).toBe(400);
    expect((await response.json()).success).toBe(false);
    expect(grantCtoCredit).not.toHaveBeenCalled();
  });

  it('201 with the credit; the granter is the session user and role', async () => {
    const response = await post(valid);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      success: true,
      data: {
        creditId: 'c1',
        userId: USER_IDS.maya,
        name: 'Maya Santos',
        days: 1.5,
        workedOn: '2026-12-05',
        expiresOn: '2027-03-05',
      },
    });
    expect(grantCtoCredit).toHaveBeenCalledWith(
      { id: USER_IDS.daniel, role: 'manager' },
      { ...valid },
    );
    expect(notifyCtoCredited).toHaveBeenCalledOnce();
    expect(notifyCtoCredited).toHaveBeenCalledWith('c1');
    expect(notifyCtoCredited.mock.invocationCallOrder[0]!).toBeGreaterThan(
      grantCtoCredit.mock.invocationCallOrder[0]!,
    );
  });

  it('a refusal from the data layer is the standard envelope', async () => {
    grantCtoCredit.mockRejectedValue(
      new AppError('FORBIDDEN', 'You can only credit CTO to people you review'),
    );
    const response = await post(valid);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      success: false,
      error: { code: 'FORBIDDEN', message: 'You can only credit CTO to people you review' },
    });
    expect(notifyCtoCredited).not.toHaveBeenCalled();
  });
});
