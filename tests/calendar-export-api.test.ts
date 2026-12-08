// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type LeaveRequestView } from '@/lib/types/domain';

/**
 * GET /api/calendar/export (TASK-050) at the HTTP boundary: session, limit, which tab, and the
 * file. Whose leave is in a tab is getCalendarExport's SQL (tests/db/calendar-export); here it is
 * a stub that records what it was asked.
 */

const cookieJar = vi.hoisted(() => ({ role: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'lt_session' && cookieJar.role ? { name, value: cookieJar.role } : undefined,
  }),
}));
const getCalendarExport = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/team', () => ({ getCalendarExport, CALENDAR_EXPORT_LIMIT: 2 }));
const warn = vi.hoisted(() => vi.fn());
vi.mock('@/lib/logger', () => {
  const log = { info: vi.fn(), warn, error: vi.fn(), child: () => log };
  return { logger: log };
});
const claimApiRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/rate-limits', () => ({ claimApiRequest }));
vi.mock('@/lib/data/sessions', async () => ({
  findSession: (await import('./support/fake-sessions')).findSessionByRole,
}));
const { GET } = await import('@/app/api/calendar/export/route');

const leave: LeaveRequestView = {
  id: '00000000-0000-4000-8000-000000000501',
  userId: USER_IDS.maya,
  leaveTypeId: LEAVE_TYPE_IDS.vacation,
  startDate: '2026-12-21',
  endDate: '2026-12-24',
  startHalfDay: false,
  endHalfDay: false,
  reason: 'Family holiday',
  status: 'approved',
  decidedBy: USER_IDS.daniel,
  decidedAt: '2026-11-19T02:00:00Z',
  decisionReason: 'Enjoy',
  cancelledAt: null,
  isDeleted: false,
  createdAt: '2026-11-18T09:12:00Z',
  requester: { id: USER_IDS.maya, name: 'Maya Santos', email: 'maya@example.com' },
  leaveType: { id: LEAVE_TYPE_IDS.vacation, name: 'Vacation', tracksBalance: true },
  days: 4,
  decider: { id: USER_IDS.daniel, name: 'Daniel Okafor' },
};

const get = (query = '') =>
  GET(new NextRequest(`http://localhost:3000/api/calendar/export${query}`), {
    params: Promise.resolve({}),
  });

beforeEach(() => {
  cookieJar.role = 'employee';
  getCalendarExport.mockReset().mockResolvedValue([leave]);
  claimApiRequest.mockReset().mockResolvedValue(undefined);
  warn.mockReset();
});

describe('GET /api/calendar/export', () => {
  it('401 without a session, before the limit or any read', async () => {
    cookieJar.role = undefined;
    expect((await get()).status).toBe(401);
    expect(claimApiRequest).not.toHaveBeenCalled();
    expect(getCalendarExport).not.toHaveBeenCalled();
  });

  it('429 over the limit — the per-request file’s own 30 an hour — before any read (AC4)', async () => {
    claimApiRequest.mockRejectedValue(
      new AppError('RATE_LIMITED', 'Too many — try again in 20 minutes.', {
        retryAfterSeconds: 1200,
      }),
    );
    const response = await get();
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('1200');
    expect(claimApiRequest).toHaveBeenCalledWith(USER_IDS.maya, 'calendar');
    expect(getCalendarExport).not.toHaveBeenCalled();
  });

  it.each([
    ['employee', '', USER_IDS.maya, 'mine'],
    // An employee has no team tab: asking for one is their own leave, never more (AC2).
    ['employee', '?view=team', USER_IDS.maya, 'mine'],
    ['manager', '', USER_IDS.daniel, 'mine'],
    ['manager', '?view=team', USER_IDS.daniel, 'team'],
    ['hr_admin', '?view=team', USER_IDS.priya, 'team'],
    ['manager', '?view=everyone', USER_IDS.daniel, 'mine'],
  ])('%s asking %s → the session user’s %s tab (AC2)', async (role, query, userId, view) => {
    cookieJar.role = role;
    await get(query);
    expect(getCalendarExport).toHaveBeenCalledWith({ id: userId, role }, view);
  });

  it('never takes a person from the query string', async () => {
    await get(`?view=team&userId=${USER_IDS.daniel}&id=${USER_IDS.daniel}`);
    expect(getCalendarExport).toHaveBeenCalledWith({ id: USER_IDS.maya, role: 'employee' }, 'mine');
  });

  it('200: one .ics attachment named for the tab, private and uncached (AC1, AC3, AC4)', async () => {
    cookieJar.role = 'manager';
    const response = await get('?view=team');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="leavetrack-team-leave.ics"',
    );
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const text = await response.text();
    expect(text).toMatch(/^BEGIN:VCALENDAR\r\n/);
    expect(text).toContain('SUMMARY:Maya Santos: Vacation leave');
    expect(text).not.toMatch(/Family holiday|Enjoy|@example\.com/);
  });

  it('200 with a valid, empty calendar when there is no leave (AC1)', async () => {
    getCalendarExport.mockResolvedValue([]);
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="leavetrack-my-leave.ics"',
    );
    const text = await response.text();
    expect(text).toContain('BEGIN:VCALENDAR');
    expect(text).not.toContain('BEGIN:VEVENT');
  });

  it('warns in the logs when the file is at the cap, so later leave may be missing (code review)', async () => {
    await get();
    expect(warn).not.toHaveBeenCalled();
    getCalendarExport.mockResolvedValue([
      leave,
      { ...leave, id: '00000000-0000-4000-8000-000000000502' },
    ]);
    await get();
    expect(warn).toHaveBeenCalledWith(
      { userId: USER_IDS.maya, view: 'mine' },
      'calendar.export_at_limit',
    );
  });
});
