// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';

/**
 * POST /api/leave-requests (TASK-011) — the HTTP boundary: session, content type,
 * validation and envelopes. The database behaviour is covered in
 * tests/db/leave-requests.db.test.ts; here the data service is a spy, so
 * "no row created" means "the service was never called".
 */

const cookieJar = vi.hoisted(() => ({ role: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'mock-role' && cookieJar.role ? { name, value: cookieJar.role } : undefined,
  }),
}));

const submitLeaveRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/leave-requests', () => ({ submitLeaveRequest }));

vi.stubEnv('APP_ENV', 'development');
const { POST } = await import('@/app/api/leave-requests/route');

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

  it('submits as the session user, ignoring any userId in the body', async () => {
    const response = await post({ ...valid, userId: USER_IDS.grace });
    expect(response.status).toBe(201);
    expect(submitLeaveRequest).toHaveBeenCalledWith(
      USER_IDS.maya,
      expect.not.objectContaining({ userId: expect.anything() }),
    );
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

  it('maps a service conflict to 409 in the error envelope', async () => {
    submitLeaveRequest.mockRejectedValue(new AppError('CONFLICT', 'These dates overlap'));
    const response = await post(valid);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toEqual({
      code: 'CONFLICT',
      message: 'These dates overlap',
    });
  });

  it('is open to every role — managers and HR take leave too', async () => {
    for (const role of ['manager', 'hr_admin']) {
      cookieJar.role = role;
      expect((await post(valid)).status).toBe(201);
    }
  });
});
