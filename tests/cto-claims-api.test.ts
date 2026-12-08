// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { USER_IDS } from '@/lib/mock/fixtures';

/**
 * The CTO claim routes (TASK-047) at the HTTP boundary: session, limits, ids, bodies, and that the
 * acting user comes from the session. Scope and finality are SQL (tests/db/cto-claims); stubs here.
 * Emails (TASK-049): each route's hook once the action has saved, never after a failure.
 */

const cookieJar = vi.hoisted(() => ({ role: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'lt_session' && cookieJar.role ? { name, value: cookieJar.role } : undefined,
  }),
}));
const data = vi.hoisted(() => ({
  submitCtoClaim: vi.fn(),
  decideCtoClaim: vi.fn(),
  cancelCtoClaim: vi.fn(),
}));
vi.mock('@/lib/data/cto-claims', () => data);
const claimApiRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/rate-limits', () => ({ claimApiRequest }));
const notifications = vi.hoisted(() => ({
  notifyCtoClaimSubmitted: vi.fn(),
  notifyCtoClaimDecided: vi.fn(),
}));
vi.mock('@/lib/notifications', () => notifications);
vi.mock('@/lib/data/sessions', async () => ({
  findSession: (await import('./support/fake-sessions')).findSessionByRole,
}));
const submitRoute = await import('@/app/api/cto-claims/route');
const decisionRoute = await import('@/app/api/cto-claims/[id]/decision/route');
const cancelRoute = await import('@/app/api/cto-claims/[id]/cancel/route');

const ID = '00000000-0000-4000-8000-000000000a01';
const request = (path: string, body: unknown) =>
  new NextRequest(`http://localhost:3000${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const submit = (body: unknown) =>
  submitRoute.POST(request('/api/cto-claims', body), { params: Promise.resolve({}) });
const decision = (body: unknown, id = ID) =>
  decisionRoute.POST(request(`/api/cto-claims/${id}/decision`, body), {
    params: Promise.resolve({ id }),
  });
const cancel = (body: unknown, id = ID) =>
  cancelRoute.POST(request(`/api/cto-claims/${id}/cancel`, body), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  cookieJar.role = 'employee';
  for (const fn of Object.values(data)) fn.mockReset();
  data.submitCtoClaim.mockResolvedValue({ id: ID, status: 'pending' });
  data.decideCtoClaim.mockResolvedValue({ claimId: ID, status: 'approved', creditId: 'c1' });
  data.cancelCtoClaim.mockResolvedValue({ claimId: ID, status: 'cancelled', creditId: null });
  claimApiRequest.mockReset().mockResolvedValue(undefined);
  for (const fn of Object.values(notifications)) fn.mockReset().mockResolvedValue(undefined);
});

const valid = { days: 1, workedOn: '2026-12-05', reason: 'Saturday cutover' };

describe('POST /api/cto-claims', () => {
  it('401 without a session', async () => {
    cookieJar.role = undefined;
    expect((await submit(valid)).status).toBe(401);
    expect(data.submitCtoClaim).not.toHaveBeenCalled();
  });

  it('shares the submit limit with leave requests, before reading the body', async () => {
    claimApiRequest.mockRejectedValue(
      new AppError('RATE_LIMITED', 'Too many.', { retryAfterSeconds: 60 }),
    );
    expect((await submit(valid)).status).toBe(429);
    expect(claimApiRequest).toHaveBeenCalledWith(USER_IDS.maya, 'submit');
    expect(data.submitCtoClaim).not.toHaveBeenCalled();
    expect(notifications.notifyCtoClaimSubmitted).not.toHaveBeenCalled();
  });

  it.each<[Record<string, unknown>, string]>([
    [{ ...valid, days: 1.25 }, 'not a half-day step'],
    [{ ...valid, userId: USER_IDS.liam }, 'someone else as the claimant'],
    [{ ...valid, reason: '' }, 'no reason'],
  ])('400 for %s (%s)', async (body) => {
    expect((await submit(body)).status).toBe(400);
    expect(data.submitCtoClaim).not.toHaveBeenCalled();
  });

  it('201; the claimant is the session user', async () => {
    const response = await submit(valid);
    expect(response.status).toBe(201);
    expect(data.submitCtoClaim).toHaveBeenCalledWith(USER_IDS.maya, valid);
  });

  it('emails the reviewer once the claim is saved — and not when it is refused', async () => {
    expect((await submit(valid)).status).toBe(201);
    expect(notifications.notifyCtoClaimSubmitted).toHaveBeenCalledOnce();
    expect(notifications.notifyCtoClaimSubmitted).toHaveBeenCalledWith(ID);
    expect(notifications.notifyCtoClaimSubmitted.mock.invocationCallOrder[0]!).toBeGreaterThan(
      data.submitCtoClaim.mock.invocationCallOrder[0]!,
    );
    notifications.notifyCtoClaimSubmitted.mockClear();
    data.submitCtoClaim.mockRejectedValueOnce(new AppError('CONFLICT', 'Already credited'));
    expect((await submit(valid)).status).toBe(409);
    expect((await submit({ ...valid, reason: '' })).status).toBe(400);
    expect(notifications.notifyCtoClaimSubmitted).not.toHaveBeenCalled();
  });
});

describe('POST /api/cto-claims/:id/decision', () => {
  it('uses the decide limit and the session approver; reject needs a reason', async () => {
    cookieJar.role = 'manager';
    expect((await decision({ decision: 'approve' })).status).toBe(200);
    expect(claimApiRequest).toHaveBeenCalledWith(USER_IDS.daniel, 'decide');
    expect(data.decideCtoClaim).toHaveBeenCalledWith({ id: USER_IDS.daniel, role: 'manager' }, ID, {
      decision: 'approve',
    });
    expect((await decision({ decision: 'reject' })).status).toBe(400);
    expect((await decision({ decision: 'approve' }, 'not-an-id')).status).toBe(400);
  });

  it('passes the data layer’s 403 and 409 through in the envelope', async () => {
    cookieJar.role = 'manager';
    data.decideCtoClaim.mockRejectedValueOnce(
      new AppError('FORBIDDEN', 'You can’t decide this claim'),
    );
    expect((await decision({ decision: 'approve' })).status).toBe(403);
    data.decideCtoClaim.mockRejectedValueOnce(
      new AppError('CONFLICT', 'This claim was already approved'),
    );
    const conflict = await decision({ decision: 'approve' });
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error.code).toBe('CONFLICT');
    expect(notifications.notifyCtoClaimDecided).not.toHaveBeenCalled();
  });

  it('emails the claimant once the decision is saved', async () => {
    cookieJar.role = 'manager';
    data.decideCtoClaim.mockResolvedValueOnce({ claimId: ID, status: 'rejected', creditId: null });
    expect((await decision({ decision: 'reject', reason: 'Normal shift' })).status).toBe(200);
    expect(notifications.notifyCtoClaimDecided).toHaveBeenCalledOnce();
    expect(notifications.notifyCtoClaimDecided).toHaveBeenCalledWith(ID);
    expect(notifications.notifyCtoClaimDecided.mock.invocationCallOrder[0]!).toBeGreaterThan(
      data.decideCtoClaim.mock.invocationCallOrder[0]!,
    );
  });
});

describe('POST /api/cto-claims/:id/cancel', () => {
  it('uses the cancel limit and the session user; the body must be empty', async () => {
    expect((await cancel({})).status).toBe(200);
    expect(claimApiRequest).toHaveBeenCalledWith(USER_IDS.maya, 'cancel');
    expect(data.cancelCtoClaim).toHaveBeenCalledWith(USER_IDS.maya, ID);
    expect((await cancel({ userId: USER_IDS.liam })).status).toBe(400);
    // Withdrawing sends nothing, as for leave.
    for (const fn of Object.values(notifications)) expect(fn).not.toHaveBeenCalled();
  });
});
