// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { USER_IDS } from '@/lib/mock/fixtures';

/**
 * POST /api/leave-requests/:id/decision (TASK-014) at the HTTP boundary: session, id, content
 * type, validation and envelopes. Scope, locking, balances and audit rows are covered against
 * Postgres in tests/db/decisions.db.test.ts; here the data service is a spy, so "nothing
 * decided" means "the service was never called".
 */

const cookieJar = vi.hoisted(() => ({ role: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'lt_session' && cookieJar.role ? { name, value: cookieJar.role } : undefined,
  }),
}));

const decideLeaveRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/team', () => ({ decideLeaveRequest }));
const claimApiRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/rate-limits', () => ({ claimApiRequest }));
const notifyRequestDecided = vi.hoisted(() => vi.fn());
vi.mock('@/lib/notifications', () => ({ notifyRequestDecided }));

vi.mock('@/lib/data/sessions', async () => ({
  findSession: (await import('./support/fake-sessions')).findSessionByRole,
}));
const { POST } = await import('@/app/api/leave-requests/[id]/decision/route');

const REQUEST_ID = '00000000-0000-4000-8000-000000000401';

function post(body: unknown, { id = REQUEST_ID, contentType = 'application/json' } = {}) {
  const request = new NextRequest(`http://localhost:3000/api/leave-requests/${id}/decision`, {
    method: 'POST',
    headers: { 'content-type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return POST(request, { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  cookieJar.role = 'manager';
  decideLeaveRequest.mockReset();
  notifyRequestDecided.mockReset().mockResolvedValue(undefined);
  claimApiRequest.mockReset().mockResolvedValue(undefined);
  decideLeaveRequest.mockResolvedValue({ requestId: REQUEST_ID, status: 'approved', balance: 2 });
});

describe('POST /api/leave-requests/:id/decision', () => {
  it('returns 401 without a session and decides nothing', async () => {
    cookieJar.role = undefined;
    const response = await post({ decision: 'approve' });
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe('UNAUTHORIZED');
    expect(decideLeaveRequest).not.toHaveBeenCalled();
  });

  it('rejects an id that isn’t a UUID with 400', async () => {
    const response = await post({ decision: 'approve' }, { id: 'not-a-uuid' });
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('VALIDATION_ERROR');
    expect(decideLeaveRequest).not.toHaveBeenCalled();
  });

  it('rejects a non-JSON body (cross-site form posts) with 400', async () => {
    const response = await post('decision=approve', {
      contentType: 'application/x-www-form-urlencoded',
    });
    expect(response.status).toBe(400);
    expect(decideLeaveRequest).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON with 400', async () => {
    const response = await post('{nope');
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toMatch(/not valid JSON/);
    expect(decideLeaveRequest).not.toHaveBeenCalled();
  });

  it('requires a reason to reject (US-03 AC2) — blank counts as missing', async () => {
    for (const body of [{ decision: 'reject' }, { decision: 'reject', reason: '   ' }]) {
      const response = await post(body);
      expect(response.status).toBe(400);
      expect((await response.json()).error.message).toBe('Add a reason so the employee knows why');
    }
    expect(decideLeaveRequest).not.toHaveBeenCalled();
  });

  it('rejects an unknown decision with 400', async () => {
    const response = await post({ decision: 'escalate' });
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toBe('Choose a decision: approve or reject');
    expect(decideLeaveRequest).not.toHaveBeenCalled();
  });

  it('refuses approver fields in the body — the approver is always the session (TASK-028)', async () => {
    const response = await post({
      decision: 'approve',
      approverId: USER_IDS.sofia,
      role: 'hr_admin',
    });
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toBe('Unknown fields: approverId, role');
    expect(decideLeaveRequest).not.toHaveBeenCalled();
  });

  it('decides as the session user', async () => {
    await post({ decision: 'approve' });
    expect(decideLeaveRequest).toHaveBeenCalledWith(
      { id: USER_IDS.daniel, role: 'manager' },
      REQUEST_ID,
      { decision: 'approve' },
    );
  });

  it('passes a trimmed rejection reason to the service', async () => {
    cookieJar.role = 'hr_admin';
    await post({ decision: 'reject', reason: '  Team is short that week  ' });
    expect(decideLeaveRequest).toHaveBeenCalledWith(
      { id: USER_IDS.priya, role: 'hr_admin' },
      REQUEST_ID,
      { decision: 'reject', reason: 'Team is short that week' },
    );
  });

  it('returns 200 with the outcome in the success envelope, uncached', async () => {
    const response = await post({ decision: 'approve' });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      success: true,
      data: { requestId: REQUEST_ID, status: 'approved', balance: 2 },
    });
  });

  it.each([
    ['FORBIDDEN', 403],
    ['CONFLICT', 409],
  ] as const)('maps a service %s to %i in the error envelope', async (code, status) => {
    decideLeaveRequest.mockRejectedValue(new AppError(code, 'Nope'));
    const response = await post({ decision: 'approve' });
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ success: false, error: { code, message: 'Nope' } });
    expect(notifyRequestDecided).not.toHaveBeenCalled();
  });

  it('TASK-025 AC1: once the decision is saved, notifies the employee — that request, once', async () => {
    const response = await post({ decision: 'reject', reason: 'Team cover needed' });
    expect(response.status).toBe(200);
    expect(notifyRequestDecided).toHaveBeenCalledOnce();
    expect(notifyRequestDecided).toHaveBeenCalledWith(REQUEST_ID);
    expect(decideLeaveRequest.mock.invocationCallOrder[0]).toBeLessThan(
      notifyRequestDecided.mock.invocationCallOrder[0]!,
    );
  });

  it('TASK-027 AC3: over the limit → 429 with Retry-After, before anything is decided', async () => {
    claimApiRequest.mockRejectedValue(
      new AppError('RATE_LIMITED', 'You’re doing that too often — try again in 2 minutes.', {
        retryAfterSeconds: 61,
      }),
    );
    const response = await post({ decision: 'approve' });
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('61');
    expect((await response.json()).error.code).toBe('RATE_LIMITED');
    expect(claimApiRequest).toHaveBeenCalledWith(expect.any(String), 'decide');
    expect(decideLeaveRequest).not.toHaveBeenCalled();
    expect(notifyRequestDecided).not.toHaveBeenCalled();
  });

  it('TASK-025: nothing is sent for a refused decision', async () => {
    await post({ decision: 'reject', reason: ' ' });
    await post({ decision: 'approve' }, { id: 'not-a-uuid' });
    expect(notifyRequestDecided).not.toHaveBeenCalled();
  });
});
