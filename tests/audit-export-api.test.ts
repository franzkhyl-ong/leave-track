// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { DatabaseUnavailableError } from '@/lib/db/availability';
import { logger } from '@/lib/logger';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type AuditEntryView } from '@/lib/types/domain';

/**
 * GET /api/audit/export (TASK-037) at the HTTP boundary: session, role, rate limit, filters,
 * headers and the streamed file. Which entries, in which order, is covered against Postgres in
 * tests/db/audit-export.db.test.ts; here the batches are a stub.
 */

const cookieJar = vi.hoisted(() => ({ role: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'lt_session' && cookieJar.role ? { name, value: cookieJar.role } : undefined,
  }),
}));

const batches = vi.hoisted(() => ({ value: [] as AuditEntryView[][], calls: [] as unknown[] }));
const auditEntriesInBatches = vi.hoisted(() =>
  vi.fn(async function* (query: unknown) {
    batches.calls.push(query);
    for (const batch of batches.value) yield batch;
  }),
);
vi.mock('@/lib/data/audit', () => ({ auditEntriesInBatches }));
const claimApiRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/rate-limits', () => ({ claimApiRequest }));

vi.mock('@/lib/data/sessions', async () => ({
  findSession: (await import('./support/fake-sessions')).findSessionByRole,
}));
const { GET } = await import('@/app/api/audit/export/route');

const entry = (name: string, n: number): AuditEntryView => ({
  id: `00000000-0000-4000-8000-00000000050${n}`,
  leaveRequestId: '00000000-0000-4000-8000-000000000401',
  actorId: USER_IDS.maya,
  action: 'submitted',
  occurredAt: '2026-11-25T23:30:00.000Z',
  actor: { id: USER_IDS.maya, name, role: 'employee' },
  employee: { id: USER_IDS.maya, name },
  request: {
    id: '00000000-0000-4000-8000-000000000401',
    startDate: '2026-12-21',
    endDate: '2026-12-24',
    status: 'pending',
    decidedBy: null,
    decidedAt: null,
    leaveType: { id: LEAVE_TYPE_IDS.vacation, name: 'Vacation', tracksBalance: true },
    decider: null,
  },
});

const get = (query = '') =>
  GET(new NextRequest(`http://localhost:3000/api/audit/export${query}`), {
    params: Promise.resolve({}),
  });

beforeEach(() => {
  cookieJar.role = 'hr_admin';
  batches.value = [];
  batches.calls = [];
  auditEntriesInBatches.mockClear();
  claimApiRequest.mockReset().mockResolvedValue(undefined);
});

describe('GET /api/audit/export', () => {
  it('returns 401 without a session and reads nothing', async () => {
    cookieJar.role = undefined;
    expect((await get()).status).toBe(401);
    expect(auditEntriesInBatches).not.toHaveBeenCalled();
  });

  it.each(['employee', 'manager'])(
    'returns 403 for a %s, before the limit or any read (AC1)',
    async (role) => {
      cookieJar.role = role;
      const response = await get();
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({
        success: false,
        error: { code: 'FORBIDDEN', message: 'Only HR can export the audit report' },
      });
      expect(claimApiRequest).not.toHaveBeenCalled();
      expect(auditEntriesInBatches).not.toHaveBeenCalled();
    },
  );

  it('over the limit → 429 with Retry-After, before any read (AC5)', async () => {
    claimApiRequest.mockRejectedValue(
      new AppError('RATE_LIMITED', 'You’re doing that too often — try again in 30 minutes.', {
        retryAfterSeconds: 1800,
      }),
    );
    const response = await get();
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('1800');
    expect(claimApiRequest).toHaveBeenCalledWith(USER_IDS.priya, 'export');
    expect(auditEntriesInBatches).not.toHaveBeenCalled();
  });

  it.each([
    ['?from=2026-13-01', 'an impossible date'],
    ['?from=2026-12-02&to=2026-12-01', '`from` after `to`'],
    ['?userId=not-a-uuid', 'a bad employee id'],
  ])('refuses %s (%s) with 400 in the envelope', async (query) => {
    const response = await get(query);
    expect(response.status).toBe(400);
    expect((await response.json()).success).toBe(false);
    expect(auditEntriesInBatches).not.toHaveBeenCalled();
    // A mistyped link doesn't spend one of the 10 exports an hour (code review).
    expect(claimApiRequest).not.toHaveBeenCalled();
  });

  it('streams a CSV attachment: BOM, header, then every batch’s rows (AC1, AC3, AC4)', async () => {
    batches.value = [[entry('Maya Santos', 1), entry('Peña, Ana', 2)], [entry('=cmd|calc', 3)]];
    const response = await get(`?userId=${USER_IDS.maya}&from=2026-11-01&to=2026-11-30`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('content-disposition')).toBe(
      'attachment; filename="leavetrack-audit_2026-11-01_to_2026-11-30_one-employee.csv"',
    );
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    // The same filters as the screen reach the data layer.
    expect(auditEntriesInBatches).toHaveBeenCalledWith({
      userId: USER_IDS.maya,
      from: '2026-11-01',
      to: '2026-11-30',
    });

    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = new TextDecoder().decode(bytes.slice(3)).split('\r\n');
    expect(lines[0]).toMatch(/^"Occurred at \(PHT, UTC\+08:00\)","Action"/);
    expect(lines.slice(1, -1)).toHaveLength(3);
    expect(lines[1]).toMatch(/^"2026-11-26T07:30:00\+08:00","Submitted","Maya Santos"/);
    expect(lines[2]).toContain('"Peña, Ana"');
    expect(lines[3]).toContain(`"'=cmd|calc"`); // defused (#49)
    expect(lines.at(-1)).toBe('');
  });

  it('sends a header-only file when nothing matches (AC4)', async () => {
    const response = await get('?from=2040-01-01');
    const text = new TextDecoder().decode(new Uint8Array(await response.arrayBuffer()));
    expect(text.split('\r\n').filter(Boolean)).toHaveLength(1);
    expect(response.headers.get('content-disposition')).toMatch(
      /^attachment; filename="leavetrack-audit_2040-01-01_to_\d{4}-\d{2}-\d{2}\.csv"$/,
    );
  });

  it('logs who exported how many rows — never a name (AC5)', async () => {
    const info = vi.spyOn(logger, 'info');
    batches.value = [[entry('Maya Santos', 1), entry('Liam Chen', 2)]];
    await (await get('?from=2026-11-01')).arrayBuffer();
    expect(info).toHaveBeenCalledWith(
      { userId: USER_IDS.priya, rows: 2, employeeFilter: false, from: '2026-11-01', to: null },
      'audit.exported',
    );
    expect(JSON.stringify(info.mock.calls)).not.toMatch(/Maya|Liam|@/);
  });

  it('a database outage on the first batch is a 503 envelope, not a 200 with an empty file', async () => {
    auditEntriesInBatches.mockImplementationOnce(async function* () {
      throw new DatabaseUnavailableError();
    });
    const response = await get();
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBeTruthy();
    expect((await response.json()).error.code).toBe('SERVICE_UNAVAILABLE');
  });

  it('a download the browser cancels mid-file is logged, not reported as a failure', async () => {
    const error = vi.spyOn(logger, 'error');
    const info = vi.spyOn(logger, 'info');
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    auditEntriesInBatches.mockImplementationOnce(async function* () {
      yield [entry('Maya Santos', 1)];
      await held; // the second batch is still being read when the browser gives up
      yield [entry('Liam Chen', 2)];
    });
    const response = await get();
    const reader = response.body!.getReader();
    await reader.read(); // BOM + header
    await reader.read(); // the first batch
    const pending = reader.read(); // asks for the second batch
    await reader.cancel();
    release();
    await pending.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(error).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith(
      { userId: USER_IDS.priya, rows: 1 },
      'audit.export_cancelled',
    );
  });
});
