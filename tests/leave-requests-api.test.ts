// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { encodeCursor } from '@/lib/validation/pagination';

/**
 * /api/leave-requests — POST (TASK-011) and GET ?scope=mine (TASK-012) at the HTTP
 * boundary: session, content type, validation and envelopes. The database behaviour is covered in
 * tests/db/leave-requests.db.test.ts; here the data service is a spy, so
 * "no row created" means "the service was never called".
 */

const cookieJar = vi.hoisted(() => ({ role: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'lt_session' && cookieJar.role ? { name, value: cookieJar.role } : undefined,
  }),
}));

const submitLeaveRequest = vi.hoisted(() => vi.fn());
const getMyRequests = vi.hoisted(() => vi.fn());
const getBalanceSummaries = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/leave-requests', () => ({ submitLeaveRequest, getMyRequests }));
vi.mock('@/lib/data/leave-balances', () => ({ getBalanceSummaries }));
const getTeamRequests = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/team', () => ({ getTeamRequests }));
const claimApiRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/rate-limits', () => ({ claimApiRequest }));
const notifyRequestSubmitted = vi.hoisted(() => vi.fn());
vi.mock('@/lib/notifications', () => ({ notifyRequestSubmitted }));

vi.mock('@/lib/data/sessions', async () => ({
  findSession: (await import('./support/fake-sessions')).findSessionByRole,
}));
const { GET, POST } = await import('@/app/api/leave-requests/route');

const valid = {
  leaveTypeId: LEAVE_TYPE_IDS.vacation,
  startDate: '2026-12-21',
  endDate: '2026-12-24',
  reason: 'Family holiday',
};

function post(body: unknown, contentType = 'application/json') {
  const request = new NextRequest('http://localhost:3000/api/leave-requests', {
    method: 'POST',
    headers: { 'content-type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return POST(request, { params: Promise.resolve({}) });
}

beforeEach(() => {
  cookieJar.role = 'employee';
  notifyRequestSubmitted.mockReset().mockResolvedValue(undefined);
  claimApiRequest.mockReset().mockResolvedValue(undefined);
  submitLeaveRequest.mockReset();
  submitLeaveRequest.mockResolvedValue({
    request: { id: 'r1', status: 'pending' },
    approver: { kind: 'manager', id: USER_IDS.daniel, name: 'Daniel Okafor' },
    warning: null,
  });
});

describe('POST /api/leave-requests', () => {
  it('returns 401 without a session and never writes', async () => {
    cookieJar.role = undefined;
    const response = await post(valid);
    expect(response.status).toBe(401);
    expect((await response.json()).error.code).toBe('UNAUTHORIZED');
    expect(submitLeaveRequest).not.toHaveBeenCalled();
  });

  it('rejects a non-JSON body (cross-site form posts) with 400', async () => {
    const response = await post('leaveTypeId=x', 'application/x-www-form-urlencoded');
    expect(response.status).toBe(400);
    expect(submitLeaveRequest).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON with 400', async () => {
    const response = await post('{not json');
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toMatch(/not valid JSON/);
    expect(submitLeaveRequest).not.toHaveBeenCalled();
  });

  it('rejects an end date before the start date — no row created (US-01 AC2)', async () => {
    const response = await post({ ...valid, endDate: '2026-12-20' });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'End date can’t be before the start date' },
    });
    expect(submitLeaveRequest).not.toHaveBeenCalled();
  });

  it('rejects year 0000 with 400 — no row is attempted', async () => {
    const response = await post({ ...valid, startDate: '0000-12-30', endDate: '0000-12-31' });
    expect(response.status).toBe(400);
    expect(submitLeaveRequest).not.toHaveBeenCalled();
  });

  it('refuses a userId in the body — the requester is always the session user (TASK-028)', async () => {
    const response = await post({ ...valid, userId: USER_IDS.grace });
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toBe('Unknown field: userId');
    expect(submitLeaveRequest).not.toHaveBeenCalled();
  });

  it('refuses a body over 16 KB with 413, before parsing it (TASK-028)', async () => {
    const response = await post({ ...valid, reason: 'x'.repeat(20_000) });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({
      success: false,
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'The request is too large (the limit is 16 KB)',
      },
    });
    expect(submitLeaveRequest).not.toHaveBeenCalled();
  });

  it('submits as the session user', async () => {
    expect((await post(valid)).status).toBe(201);
    expect(submitLeaveRequest).toHaveBeenCalledWith(USER_IDS.maya, expect.any(Object));
  });

  it('returns 201 with the standard success envelope', async () => {
    const response = await post(valid);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.data.approver.name).toBe('Daniel Okafor');
    expect(submitLeaveRequest).toHaveBeenCalledWith(
      USER_IDS.maya,
      expect.objectContaining({ startHalfDay: false, endHalfDay: false }),
    );
  });

  it('maps a service conflict to 409 in the error envelope — and tells nobody', async () => {
    submitLeaveRequest.mockRejectedValue(new AppError('CONFLICT', 'These dates overlap'));
    const response = await post(valid);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toEqual({
      code: 'CONFLICT',
      message: 'These dates overlap',
    });
    expect(notifyRequestSubmitted).not.toHaveBeenCalled();
  });

  it('TASK-025 AC2: once the request is saved, notifies its approver — that request, once', async () => {
    const response = await post(valid);
    expect(response.status).toBe(201);
    expect(notifyRequestSubmitted).toHaveBeenCalledOnce();
    expect(notifyRequestSubmitted).toHaveBeenCalledWith('r1');
    // After the save, never before it.
    expect(submitLeaveRequest.mock.invocationCallOrder[0]).toBeLessThan(
      notifyRequestSubmitted.mock.invocationCallOrder[0]!,
    );
  });

  it('TASK-027 AC3: over the limit → 429 with Retry-After, before the body is read or anything written', async () => {
    claimApiRequest.mockRejectedValue(
      new AppError('RATE_LIMITED', 'You’re doing that too often — try again in 7 minutes.', {
        retryAfterSeconds: 400,
      }),
    );
    const response = await post('not even json', 'text/plain');
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('400');
    expect(await response.json()).toEqual({
      success: false,
      error: {
        code: 'RATE_LIMITED',
        message: 'You’re doing that too often — try again in 7 minutes.',
      },
    });
    expect(claimApiRequest).toHaveBeenCalledWith(USER_IDS.maya, 'submit');
    expect(submitLeaveRequest).not.toHaveBeenCalled();
    expect(notifyRequestSubmitted).not.toHaveBeenCalled();
  });

  it('TASK-027: counts against the session user, never a userId in the body', async () => {
    await post({ ...valid, userId: USER_IDS.grace });
    expect(claimApiRequest).toHaveBeenCalledWith(USER_IDS.maya, 'submit');
  });

  it('TASK-025: nothing is sent for a request that is refused', async () => {
    await post({ ...valid, endDate: '2026-01-01' });
    await post('not json', 'text/plain');
    expect(notifyRequestSubmitted).not.toHaveBeenCalled();
  });

  it('passes Unpaid straight to the data layer and reads no balance itself (TASK-018 AC2)', async () => {
    // The data layer is mocked here, so this only proves the route adds no balance check of its
    // own. That Unpaid is never warned or blocked is proven in tests/db/leave-requests.db.test.ts.
    getBalanceSummaries.mockClear();
    const unpaid = { ...valid, leaveTypeId: LEAVE_TYPE_IDS.unpaid, endDate: '2027-01-29' };
    const response = await post(unpaid);
    expect(response.status).toBe(201);
    expect(submitLeaveRequest).toHaveBeenCalledWith(
      USER_IDS.maya,
      expect.objectContaining({ leaveTypeId: LEAVE_TYPE_IDS.unpaid }),
    );
    expect(getBalanceSummaries).not.toHaveBeenCalled();
  });

  it('is open to every role — managers and HR take leave too', async () => {
    for (const role of ['manager', 'hr_admin']) {
      cookieJar.role = role;
      expect((await post(valid)).status).toBe(201);
    }
  });
});

describe('GET /api/leave-requests?scope=mine', () => {
  function get(query: string) {
    const request = new NextRequest(`http://localhost:3000/api/leave-requests${query}`);
    return GET(request, { params: Promise.resolve({}) });
  }

  beforeEach(() => {
    getMyRequests.mockReset().mockResolvedValue({ requests: [{ id: 'r1' }], nextCursor: 'next' });
    getBalanceSummaries.mockReset().mockResolvedValue([{ leaveType: { name: 'Vacation' } }]);
  });

  it('returns 401 without a session and reads nothing', async () => {
    cookieJar.role = undefined;
    expect((await get('?scope=mine')).status).toBe(401);
    expect(getMyRequests).not.toHaveBeenCalled();
    expect(getBalanceSummaries).not.toHaveBeenCalled();
  });

  it.each(['', '?scope=all', '?scope=mine&status=deleted', '?scope=team&view=everything'])(
    'rejects %j with 400 and reads nothing',
    async (query) => {
      const response = await get(query);
      expect(response.status).toBe(400);
      expect((await response.json()).error.code).toBe('VALIDATION_ERROR');
      expect(getMyRequests).not.toHaveBeenCalled();
    },
  );

  it('returns the session user’s requests and balances, uncached', async () => {
    const response = await get('?scope=mine');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      success: true,
      data: {
        requests: [{ id: 'r1' }],
        nextCursor: 'next',
        balances: [{ leaveType: { name: 'Vacation' } }],
      },
    });
    expect(getMyRequests).toHaveBeenCalledWith(USER_IDS.maya, {
      status: undefined,
      limit: 20,
      cursor: undefined,
    });
    expect(getBalanceSummaries).toHaveBeenCalledWith(USER_IDS.maya);
  });

  it('ignores a userId in the query string — always the session user', async () => {
    await get(`?scope=mine&userId=${USER_IDS.grace}&status=pending`);
    expect(getMyRequests).toHaveBeenCalledWith(USER_IDS.maya, {
      status: 'pending',
      limit: 20,
      cursor: undefined,
    });
    expect(getBalanceSummaries).toHaveBeenCalledWith(USER_IDS.maya);
  });

  it('passes a page cursor and size through, decoded (TASK-024)', async () => {
    const cursor = encodeCursor({
      at: '2026-10-08T07:55:00.123456Z',
      id: '0b5c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3',
    });
    await get(`?scope=mine&status=approved&limit=5&cursor=${cursor}`);
    expect(getMyRequests).toHaveBeenCalledWith(USER_IDS.maya, {
      status: 'approved',
      limit: 5,
      cursor: { at: '2026-10-08T07:55:00.123456Z', id: '0b5c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3' },
    });
  });

  it.each([
    ['a made-up cursor', '?scope=mine&cursor=not-a-cursor', /out of date/],
    [
      'a cursor that isn’t a position',
      `?scope=mine&cursor=${Buffer.from('x|y').toString('base64url')}`,
      /out of date/,
    ],
    ['a page of 0', '?scope=mine&limit=0', /1 to 100/],
    ['a page of 101', '?scope=mine&limit=101', /1 to 100/],
  ])('returns 400 for %s and reads nothing', async (_, query, message) => {
    const response = await get(query);
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toMatch(message);
    expect(getMyRequests).not.toHaveBeenCalled();
  });
});

describe('GET /api/leave-requests?scope=team (TASK-013)', () => {
  function get(query: string) {
    const request = new NextRequest(`http://localhost:3000/api/leave-requests${query}`);
    return GET(request, { params: Promise.resolve({}) });
  }

  beforeEach(() => {
    getTeamRequests.mockReset().mockResolvedValue([{ id: 'q1' }]);
  });

  it('returns 403 for an employee and never queries', async () => {
    cookieJar.role = 'employee';
    const response = await get('?scope=team');
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('FORBIDDEN');
    expect(getTeamRequests).not.toHaveBeenCalled();
  });

  it('gives a manager their pending queue by default, uncached', async () => {
    cookieJar.role = 'manager';
    const response = await get('?scope=team');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ success: true, data: { requests: [{ id: 'q1' }] } });
    expect(getTeamRequests).toHaveBeenCalledWith(
      { id: USER_IDS.daniel, role: 'manager' },
      'pending',
    );
  });

  it('gives HR their queue and honours view=decided', async () => {
    cookieJar.role = 'hr_admin';
    await get('?scope=team&view=decided');
    expect(getTeamRequests).toHaveBeenCalledWith(
      { id: USER_IDS.priya, role: 'hr_admin' },
      'decided',
    );
  });

  it('always uses the session user — a managerId in the query is ignored', async () => {
    cookieJar.role = 'manager';
    await get(`?scope=team&managerId=${USER_IDS.sofia}&role=hr_admin`);
    expect(getTeamRequests).toHaveBeenCalledWith(
      { id: USER_IDS.daniel, role: 'manager' },
      'pending',
    );
  });
});
