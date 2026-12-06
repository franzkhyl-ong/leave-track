// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';

/**
 * PUT /api/policies (TASK-022) at the HTTP boundary: session, the HR check (AC4), validation and
 * envelopes. The rules themselves are tests/db/policies.db.test.ts; here the data layer is a spy,
 * so "nothing changed" means "never called".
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

const setPolicies = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/policies', () => ({ setPolicies }));

const { PUT } = await import('@/app/api/policies/route');

const change = (rate: unknown, expected: unknown = 1.25) => ({
  userId: USER_IDS.maya,
  leaveTypeId: LEAVE_TYPE_IDS.vacation,
  rate,
  expected,
});

function put(body: unknown, contentType = 'application/json') {
  const request = new NextRequest('http://localhost:3000/api/policies', {
    method: 'PUT',
    headers: { 'content-type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return PUT(request, { params: Promise.resolve({}) });
}

beforeEach(() => {
  cookieJar.role = 'hr_admin';
  setPolicies.mockReset().mockResolvedValue({ changed: 1 });
});

describe('PUT /api/policies', () => {
  it('returns 401 without a session and changes nothing', async () => {
    cookieJar.role = undefined;
    expect((await put({ changes: [change(2)] })).status).toBe(401);
    expect(setPolicies).not.toHaveBeenCalled();
  });

  it.each(['employee', 'manager'])('returns 403 for a %s (TASK-022 AC4)', async (role) => {
    cookieJar.role = role;
    const response = await put({ changes: [change(2)] });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      success: false,
      error: { code: 'FORBIDDEN', message: 'Only HR can change leave policies' },
    });
    expect(setPolicies).not.toHaveBeenCalled();
  });

  it('saves as the signed-in HR admin, uncached', async () => {
    const response = await put({ changes: [change(2), change(0, null)] });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ success: true, data: { changed: 1 } });
    expect(setPolicies).toHaveBeenCalledWith([change(2), change(0, null)], USER_IDS.priya);
  });

  it('refuses a changedBy in the body — who changed it is the session, and nothing else (TASK-028)', async () => {
    const response = await put({ changes: [change(2)], changedBy: USER_IDS.maya });
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toBe('Unknown field: changedBy');
    expect(setPolicies).not.toHaveBeenCalled();
  });

  it('refuses an unknown field inside a change too', async () => {
    const response = await put({ changes: [{ ...change(2), userIdOverride: USER_IDS.maya }] });
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toBe('Unknown field: userIdOverride');
    expect(setPolicies).not.toHaveBeenCalled();
  });

  it.each([
    ['a rate over 5', { changes: [change(5.01)] }, /at most 5 days a month/],
    ['three decimals', { changes: [change(1.234)] }, /two decimal places/],
    ['a negative rate', { changes: [change(-1)] }, /can’t be negative/],
    ['a rate that isn’t a number', { changes: [change('1.25')] }, /Enter a number of days/],
    ['no changes', { changes: [] }, /at least one rate/],
    [
      'too many changes',
      { changes: Array.from({ length: 1001 }, () => change(2)) },
      /at most 1000/,
    ],
    ['a bad employee id', { changes: [{ ...change(2), userId: 'x' }] }, /Choose an employee/],
  ])('returns 400 for %s and changes nothing', async (_, body, message) => {
    const response = await put(body);
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toMatch(message);
    expect(setPolicies).not.toHaveBeenCalled();
  });

  it('refuses a save over 512 KB with 413, before parsing it (TASK-028)', async () => {
    const response = await put({ changes: [change(2)], padding: 'x'.repeat(600 * 1024) });
    expect(response.status).toBe(413);
    expect((await response.json()).error.message).toBe(
      'The request is too large (the limit is 512 KB)',
    );
    expect(setPolicies).not.toHaveBeenCalled();
  });

  it('refuses a cross-site form post (not JSON)', async () => {
    const response = await put('changes=1', 'application/x-www-form-urlencoded');
    expect(response.status).toBe(400);
    expect(setPolicies).not.toHaveBeenCalled();
  });

  it('passes on a stale rate as 409 and a refused type as 400', async () => {
    setPolicies.mockRejectedValueOnce(
      new AppError('CONFLICT', 'Maya Santos’s Vacation rate changed'),
    );
    expect((await put({ changes: [change(2)] })).status).toBe(409);
    setPolicies.mockRejectedValueOnce(
      new AppError('VALIDATION_ERROR', 'Unpaid doesn’t track a balance, so it has no rate'),
    );
    const refused = await put({ changes: [change(2)] });
    expect(refused.status).toBe(400);
    expect((await refused.json()).error.message).toMatch(/Unpaid/);
  });
});
