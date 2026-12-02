// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { USER_IDS } from '@/lib/mock/fixtures';
import { encodeCursor } from '@/lib/validation/pagination';

/**
 * GET /api/audit/:userId (TASK-015) at the HTTP boundary: session, role, validation and
 * envelopes. The report itself is covered against Postgres in tests/db/audit.db.test.ts;
 * here the data layer is a spy, so "nothing read" means "never called".
 */

const cookieJar = vi.hoisted(() => ({ role: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'lt_session' && cookieJar.role ? { name, value: cookieJar.role } : undefined,
  }),
}));

const getAuditReport = vi.hoisted(() => vi.fn());
const getEmployee = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/audit', () => ({ getAuditReport }));
vi.mock('@/lib/data/users', () => ({ getEmployee }));

vi.mock('@/lib/data/sessions', async () => ({
  findSession: (await import('./support/fake-sessions')).findSessionByRole,
}));
const { GET } = await import('@/app/api/audit/[userId]/route');

const REPORT = { entries: [], total: 0, first: 0, nextCursor: null, retainedDeleted: 0 };

function get(userId: string, query = '') {
  const request = new NextRequest(`http://localhost:3000/api/audit/${userId}${query}`);
  return GET(request, { params: Promise.resolve({ userId }) });
}

beforeEach(() => {
  cookieJar.role = 'hr_admin';
  getAuditReport.mockReset().mockResolvedValue(REPORT);
  getEmployee.mockReset().mockResolvedValue({ id: USER_IDS.maya, name: 'Maya Santos' });
});

describe('GET /api/audit/:userId', () => {
  it('returns 401 without a session and reads nothing', async () => {
    cookieJar.role = undefined;
    const response = await get(USER_IDS.maya);
    expect(response.status).toBe(401);
    expect(getAuditReport).not.toHaveBeenCalled();
  });

  it.each(['employee', 'manager'])('returns 403 for a %s and reads nothing', async (role) => {
    cookieJar.role = role;
    const response = await get(USER_IDS.maya);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      success: false,
      error: { code: 'FORBIDDEN', message: 'Only HR can run the audit report' },
    });
    expect(getEmployee).not.toHaveBeenCalled();
    expect(getAuditReport).not.toHaveBeenCalled();
  });

  it('rejects an ID that isn’t a UUID with 400', async () => {
    const response = await get('not-a-uuid');
    expect(response.status).toBe(400);
    expect(getAuditReport).not.toHaveBeenCalled();
  });

  it('rejects dates that aren’t YYYY-MM-DD, or a start after the end, with 400', async () => {
    expect((await get(USER_IDS.maya, '?from=01/02/2026')).status).toBe(400);
    const reversed = await get(USER_IDS.maya, '?from=2026-11-30&to=2026-11-01');
    expect(reversed.status).toBe(400);
    expect((await reversed.json()).error.message).toBe(
      'The start date must be on or before the end date',
    );
    expect(getAuditReport).not.toHaveBeenCalled();
  });

  it('rejects year 0000 with 400 — Postgres has no year 0, so it must never reach the query', async () => {
    const response = await get(USER_IDS.maya, '?from=0000-01-01');
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toBe('Enter the start date as YYYY-MM-DD');
    expect(getAuditReport).not.toHaveBeenCalled();
  });

  it('returns 404 for an employee who doesn’t exist', async () => {
    getEmployee.mockResolvedValue(null);
    const response = await get(USER_IDS.maya);
    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe('NOT_FOUND');
    expect(getAuditReport).not.toHaveBeenCalled();
  });

  it('returns the employee and their report, uncached', async () => {
    const response = await get(USER_IDS.maya, '?from=2023-01-01&to=2026-11-30');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      success: true,
      data: { employee: { id: USER_IDS.maya, name: 'Maya Santos' }, ...REPORT },
    });
    expect(getAuditReport).toHaveBeenCalledWith(
      { userId: USER_IDS.maya, from: '2023-01-01', to: '2026-11-30' },
      { cursor: undefined },
    );
  });

  it('reports on the employee in the path, whatever the query says', async () => {
    await get(USER_IDS.maya, `?userId=${USER_IDS.noah}`);
    expect(getAuditReport).toHaveBeenCalledWith({ userId: USER_IDS.maya }, { cursor: undefined });
  });

  it('passes the next page’s cursor, and refuses a made-up one (TASK-024)', async () => {
    const cursor = encodeCursor({ at: '2026-10-08T07:55:00.123456Z', id: USER_IDS.maya });
    await get(USER_IDS.maya, `?cursor=${cursor}`);
    expect(getAuditReport).toHaveBeenCalledWith(
      { userId: USER_IDS.maya },
      { cursor: { at: '2026-10-08T07:55:00.123456Z', id: USER_IDS.maya } },
    );
    getAuditReport.mockClear();
    const bad = await get(USER_IDS.maya, '?cursor=forged');
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.message).toMatch(/out of date/);
    expect(getAuditReport).not.toHaveBeenCalled();
  });
});
