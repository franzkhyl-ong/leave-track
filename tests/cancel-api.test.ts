// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { USER_IDS } from '@/lib/mock/fixtures';

/**
 * POST /api/leave-requests/:id/cancel (TASK-036) at the HTTP boundary: session, rate limit, id,
 * body and envelopes. Scope, locking, the audit row and the race are covered against Postgres in
 * tests/db/cancel-request.db.test.ts; here the data service is a spy, so "nothing cancelled"
 * means "the service was never called".
 */

const cookieJar = vi.hoisted(() => ({ role: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'lt_session' && cookieJar.role ? { name, value: cookieJar.role } : undefined,
  }),
}));

const cancelLeaveRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/leave-requests', () => ({ cancelLeaveRequest }));
const claimApiRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/rate-limits', () => ({ claimApiRequest }));
const notifications = vi.hoisted(() => ({ notifyRequestDecided: vi.fn() }));
vi.mock('@/lib/notifications', () => notifications);

vi.mock('@/lib/data/sessions', async () => ({
  findSession: (await import('./support/fake-sessions')).findSessionByRole,
}));
const { POST } = await import('@/app/api/leave-requests/[id]/cancel/route');

const REQUEST_ID = '00000000-0000-4000-8000-000000000401';
const OUTCOME = {
  requestId: REQUEST_ID,
  status: 'cancelled',
  cancelledAt: '2026-12-07T02:00:00.000Z',
};

function post(body: unknown, { id = REQUEST_ID, contentType = 'application/json' } = {}) {
  const request = new NextRequest(`http://localhost:3000/api/leave-requests/${id}/cancel`, {
    method: 'POST',
    headers: { 'content-type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return POST(request, { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  cookieJar.role = 'employee';
  cancelLeaveRequest.mockReset().mockResolvedValue(OUTCOME);
  claimApiRequest.mockReset().mockResolvedValue(undefined);
  notifications.notifyRequestDecided.mockReset();
});

describe('POST /api/leave-requests/:id/cancel', () => {
  it('cancels as the session user, never anyone named in the request', async () => {
    const response = await post({});
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ success: true, data: OUTCOME });
    expect(cancelLeaveRequest).toHaveBeenCalledWith(USER_IDS.maya, REQUEST_ID);
    expect(notifications.notifyRequestDecided).not.toHaveBeenCalled(); // no email (EPIC-4)
  });

  it('returns 401 without a session and cancels nothing', async () => {
    cookieJar.role = undefined;
    const response = await post({});
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe('UNAUTHORIZED');
    expect(cancelLeaveRequest).not.toHaveBeenCalled();
  });

  it('over the limit → 429 with Retry-After, before anything is cancelled', async () => {
    claimApiRequest.mockRejectedValue(
      new AppError('RATE_LIMITED', 'You’re doing that too often — try again in 2 minutes.', {
        retryAfterSeconds: 61,
      }),
    );
    const response = await post({});
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('61');
    expect(claimApiRequest).toHaveBeenCalledWith(USER_IDS.maya, 'cancel');
    expect(cancelLeaveRequest).not.toHaveBeenCalled();
  });

  it.each([
    ['an id that isn’t a UUID', () => post({}, { id: 'not-a-uuid' })],
    [
      'a field in the body — the user comes from the session',
      () => post({ userId: USER_IDS.liam }),
    ],
    ['a non-JSON body (a cross-site form post)', () => post('', { contentType: 'text/plain' })],
    ['malformed JSON', () => post('{nope')],
  ])('refuses %s with 400', async (_case, send) => {
    const response = await send();
    expect(response.status).toBe(400);
    expect((await response.json()).success).toBe(false);
    expect(cancelLeaveRequest).not.toHaveBeenCalled();
  });

  it.each([
    ['FORBIDDEN', 403, 'You can’t cancel this request'],
    ['CONFLICT', 409, 'This request was already approved'],
  ] as const)('passes %s through as %i in the standard envelope', async (code, status, message) => {
    cancelLeaveRequest.mockRejectedValue(new AppError(code, message));
    const response = await post({});
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ success: false, error: { code, message } });
  });
});
