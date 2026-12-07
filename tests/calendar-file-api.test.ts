// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type LeaveStatus, type RequestDetails } from '@/lib/types/domain';

/**
 * GET /api/leave-requests/:id/calendar (TASK-044) at the HTTP boundary: session, limit, id, scope
 * and the file. Who may read a request is getRequestDetails' SQL (tests/db/request-details); here
 * it is a stub that records what it was asked.
 */

const cookieJar = vi.hoisted(() => ({ role: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'lt_session' && cookieJar.role ? { name, value: cookieJar.role } : undefined,
  }),
}));
const getRequestDetails = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/request-details', () => ({ getRequestDetails }));
const claimApiRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/rate-limits', () => ({ claimApiRequest }));
vi.mock('@/lib/data/sessions', async () => ({
  findSession: (await import('./support/fake-sessions')).findSessionByRole,
}));
const { GET } = await import('@/app/api/leave-requests/[id]/calendar/route');

const ID = '00000000-0000-4000-8000-000000000401';
const details = (status: LeaveStatus): RequestDetails => ({
  request: {
    id: ID,
    userId: USER_IDS.maya,
    leaveTypeId: LEAVE_TYPE_IDS.vacation,
    startDate: '2026-12-21',
    endDate: '2026-12-24',
    startHalfDay: false,
    endHalfDay: false,
    reason: 'Family holiday',
    status,
    decidedBy: null,
    decidedAt: null,
    decisionReason: null,
    cancelledAt: null,
    isDeleted: false,
    createdAt: '2026-11-18T09:12:00Z',
    requester: { id: USER_IDS.maya, name: 'Maya Santos', email: 'maya@example.com' },
    leaveType: { id: LEAVE_TYPE_IDS.vacation, name: 'Vacation', tracksBalance: true },
    days: 4,
    decider: null,
  },
  history: [],
  canCancel: false,
  canReview: false,
  isManager: false,
});

const get = (id = ID) =>
  GET(new NextRequest(`http://localhost:3000/api/leave-requests/${id}/calendar`), {
    params: Promise.resolve({ id }),
  });

beforeEach(() => {
  cookieJar.role = 'employee';
  getRequestDetails.mockReset();
  claimApiRequest.mockReset().mockResolvedValue(undefined);
});

describe('GET /api/leave-requests/:id/calendar', () => {
  it('401 without a session, before the limit or any read', async () => {
    cookieJar.role = undefined;
    expect((await get()).status).toBe(401);
    expect(claimApiRequest).not.toHaveBeenCalled();
    expect(getRequestDetails).not.toHaveBeenCalled();
  });

  it('429 over the limit, before any read (AC4)', async () => {
    claimApiRequest.mockRejectedValue(
      new AppError('RATE_LIMITED', 'Too many — try again in 20 minutes.', {
        retryAfterSeconds: 1200,
      }),
    );
    const response = await get();
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('1200');
    expect(claimApiRequest).toHaveBeenCalledWith(USER_IDS.maya, 'calendar');
    expect(getRequestDetails).not.toHaveBeenCalled();
  });

  it('400 for an id that isn’t one — without spending one of the 30 an hour', async () => {
    const response = await get('not-a-uuid');
    expect(response.status).toBe(400);
    expect(getRequestDetails).not.toHaveBeenCalled();
    expect(claimApiRequest).not.toHaveBeenCalled();
  });

  it.each([
    ['not visible to you (or unknown, or deleted)', null],
    ['pending', details('pending')],
    ['rejected', details('rejected')],
    ['cancelled', details('cancelled')],
  ])('404 envelope when %s — one answer for all (AC2)', async (_case, result) => {
    getRequestDetails.mockResolvedValue(result);
    const response = await get();
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Leave request not found' },
    });
  });

  it('asks for the request as the session user — never anyone else', async () => {
    getRequestDetails.mockResolvedValue(details('approved'));
    await get();
    expect(getRequestDetails).toHaveBeenCalledWith(USER_IDS.maya, ID);
  });

  it('200: an .ics attachment, private and uncached (AC1, AC4)', async () => {
    getRequestDetails.mockResolvedValue(details('approved'));
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="leavetrack-vacation-2026-12-21.ics"',
    );
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const text = await response.text();
    expect(text).toMatch(/^BEGIN:VCALENDAR\r\n/);
    expect(text).toContain('SUMMARY:Vacation leave');
    expect(text).toContain('DTEND;VALUE=DATE:20261225');
    expect(text).not.toContain('Family holiday');
  });
});
