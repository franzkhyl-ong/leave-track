import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getBalanceSummaries } from '@/lib/data/leave-balances';
import { getMyRequestCounts, getMyRequests, submitLeaveRequest } from '@/lib/data/leave-requests';
import { decodeCursor, encodeCursor } from '@/lib/validation/pagination';
import { LAST_ACCRUAL_AT, LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-012 — "my" reads against real Postgres (seeded from the fixtures).
 * Seeded state these cases rely on:
 *   Maya — Vacation 3 (4 days pending: 21–24 Dec 2026), Sick 6.64 (an approved 2-day request),
 *          an approved Vacation and a rejected Unpaid request. 4 requests in all.
 *   Liam — Vacation 9.75 (3 days pending) plus a soft-deleted 5-day pending request.
 */

let db: TestDatabase;
let sql: postgres.Sql;

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
  await db.applySeed();
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

const byName = async (userId: string) =>
  Object.fromEntries(
    (await getBalanceSummaries(userId, sql)).map((summary) => [summary.leaveType.name, summary]),
  );

describe('AC1 — current balance per leave type, as of the last accrual', () => {
  it('returns Vacation, Sick, Unpaid and CTO in display order with the confirmed balances', async () => {
    const summaries = await getBalanceSummaries(USER_IDS.maya, sql);
    expect(summaries.map((summary) => summary.leaveType.name)).toEqual([
      'Vacation',
      'Sick',
      'Unpaid',
      'CTO',
    ]);
    const { Vacation, Sick } = await byName(USER_IDS.maya);
    expect(Vacation).toMatchObject({ confirmed: 3, asOf: new Date(LAST_ACCRUAL_AT).toISOString() });
    expect(Sick?.confirmed).toBe(6.64);
  });

  it('reports Unpaid as untracked: no balance and no as-of date (US-08 AC2)', async () => {
    const { Unpaid } = await byName(USER_IDS.maya);
    expect(Unpaid).toMatchObject({ confirmed: null, asOf: null, pending: 0 });
  });

  it('shows 0 days, with no as-of date, when a tracked type has no balance row yet', async () => {
    const [newcomer] = await sql<[{ id: string }]>`
      insert into users (name, email, role, manager_id)
      values ('New Starter', 'new.starter@example.com', 'employee', ${USER_IDS.daniel})
      returning id`;
    const { Vacation, Sick } = await byName(newcomer.id);
    expect(Vacation).toMatchObject({ confirmed: 0, pending: 0, asOf: null });
    expect(Sick).toMatchObject({ confirmed: 0, pending: 0, asOf: null });
  });

  it('never mixes in another user’s balance', async () => {
    const { Vacation } = await byName(USER_IDS.liam);
    expect(Vacation?.confirmed).toBe(9.75);
  });
});

describe('AC2 — pending is shown separately and not deducted', () => {
  it('sums only pending, non-deleted requests', async () => {
    // Maya: 4 pending Vacation days; her approved Sick request isn't pending.
    const maya = await byName(USER_IDS.maya);
    expect(maya.Vacation).toMatchObject({ confirmed: 3, pending: 4 });
    expect(maya.Sick?.pending).toBe(0);
    // Liam: 3 pending; the soft-deleted 5-day pending request is excluded (BR-04).
    expect((await byName(USER_IDS.liam)).Vacation?.pending).toBe(3);
  });

  it('adds a new submission to pending and leaves the confirmed balance alone', async () => {
    await submitLeaveRequest(
      USER_IDS.aisha,
      {
        leaveTypeId: LEAVE_TYPE_IDS.sick,
        startDate: '2027-02-15',
        endDate: '2027-02-15',
        startHalfDay: false,
        endHalfDay: true,
        reason: 'Appointment',
      },
      sql,
    );
    expect((await byName(USER_IDS.aisha)).Sick).toMatchObject({ confirmed: 4.98, pending: 0.5 });
  });
});

describe('getMyRequests — the caller’s own requests only', () => {
  it('returns only that user’s requests, newest first', async () => {
    const { requests } = await getMyRequests(USER_IDS.maya, {}, sql);
    expect(requests).toHaveLength(4);
    expect(requests.every((request) => request.userId === USER_IDS.maya)).toBe(true);
    const created = requests.map((request) => request.createdAt);
    expect(created).toEqual([...created].sort().reverse());
  });

  it('excludes soft-deleted requests', async () => {
    const { requests } = await getMyRequests(USER_IDS.liam, {}, sql);
    expect(requests.map((request) => request.reason)).not.toContain(
      'Duplicate of an earlier request',
    );
    expect(requests.every((request) => !request.isDeleted)).toBe(true);
  });

  it('filters by status and limits to the newest N', async () => {
    const { requests: approved } = await getMyRequests(USER_IDS.maya, { status: 'approved' }, sql);
    expect(approved).toHaveLength(2);
    expect(approved.every((request) => request.status === 'approved')).toBe(true);
    const { requests: recent } = await getMyRequests(USER_IDS.maya, { limit: 2 }, sql);
    expect(recent.map((request) => request.reason)).toEqual(['Family holiday', 'Flu']);
  });

  it('maps the view: leave type, days, decider, dates and timestamps', async () => {
    const {
      requests: [flu],
    } = await getMyRequests(USER_IDS.maya, { status: 'approved', limit: 1 }, sql);
    expect(flu).toMatchObject({
      reason: 'Flu',
      startDate: '2026-10-06',
      endDate: '2026-10-07',
      startHalfDay: false,
      endHalfDay: false,
      days: 2,
      leaveType: { id: LEAVE_TYPE_IDS.sick, name: 'Sick', tracksBalance: true },
      requester: { id: USER_IDS.maya, name: 'Maya Santos' },
      decider: { id: USER_IDS.daniel, name: 'Daniel Okafor' },
      decidedAt: '2026-10-08T08:30:00.000Z',
      createdAt: '2026-10-08T07:55:00.000Z',
    });
  });

  it('reports half days from the stored days column', async () => {
    const {
      requests: [appointment],
    } = await getMyRequests(USER_IDS.aisha, { status: 'pending', limit: 1 }, sql);
    expect(appointment).toMatchObject({ reason: 'Appointment', endHalfDay: true, days: 0.5 });
  });
});

describe('pages (TASK-024, #22) — every request exactly once, ownership in SQL', () => {
  const PAGER = '00000000-0000-4000-8000-0000000000b1';

  beforeAll(async () => {
    await sql`
      insert into users (id, name, email, role, manager_id)
      values (${PAGER}, 'Pat Pager', 'pat.pager@example.com', 'employee', ${USER_IDS.daniel})`;
    // 45 requests a day apart, three of them sharing one timestamp to the microsecond (the id
    // breaks the tie), two more a microsecond apart, and 5 soft-deleted ones that never appear.
    await sql`
      insert into leave_requests
        (user_id, leave_type_id, start_date, end_date, reason, status, decided_by, decided_at,
         is_deleted, created_at)
      select ${PAGER}, ${LEAVE_TYPE_IDS.vacation}, date '2025-01-01' + n * 3,
             date '2025-01-01' + n * 3, 'Paged ' || n,
             case when n % 3 = 0 then 'pending' else 'approved' end::leave_status,
             case when n % 3 = 0 then null else ${USER_IDS.daniel}::uuid end,
             case when n % 3 = 0 then null else timestamptz '2026-06-01' end,
             n > 45,
             case
               when n in (10, 11, 12) then timestamptz '2026-03-01 09:00:00.123456+00'
               when n = 20 then timestamptz '2026-02-01 09:00:00.000001+00'
               when n = 21 then timestamptz '2026-02-01 09:00:00.000002+00'
               else timestamptz '2026-05-01' - n * interval '1 day'
             end
      from generate_series(1, 50) n`;
  });

  async function walk(options: { status?: 'approved' | 'pending'; limit: number }) {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await getMyRequests(
        PAGER,
        { ...options, cursor: cursor ? decodeCursor(cursor)! : undefined },
        sql,
      );
      seen.push(...page.requests.map((request) => request.id));
      expect(page.requests.length).toBeLessThanOrEqual(options.limit);
      cursor = page.nextCursor;
      pages += 1;
    } while (cursor && pages < 100);
    return { seen, pages };
  }

  async function expected(status?: string) {
    const rows = await sql<{ id: string }[]>`
      select id from leave_requests
      where user_id = ${PAGER} and not is_deleted ${status ? sql`and status = ${status}` : sql``}
      order by created_at desc, id desc`;
    return rows.map((row) => row.id);
  }

  it('walks 45 requests in pages of 20, 20 and 5, newest first, none twice or missed', async () => {
    const { seen, pages } = await walk({ limit: 20 });
    expect(pages).toBe(3);
    expect(seen).toEqual(await expected());
  });

  it('pages one at a time across identical and microsecond-apart timestamps', async () => {
    const { seen } = await walk({ limit: 1 });
    expect(seen).toEqual(await expected());
    expect(new Set(seen).size).toBe(45);
  });

  it('keeps the status filter on every page', async () => {
    const { seen } = await walk({ status: 'approved', limit: 7 });
    expect(seen).toEqual(await expected('approved'));
  });

  it('has no next page when everything fits', async () => {
    expect((await getMyRequests(PAGER, { limit: 45 }, sql)).nextCursor).toBeNull();
    expect((await getMyRequests(PAGER, { limit: 44 }, sql)).nextCursor).not.toBeNull();
  });

  it('a cursor is a position, never a permission: another person’s cursor shows only your own', async () => {
    const pagerCursor = decodeCursor((await getMyRequests(PAGER, { limit: 1 }, sql)).nextCursor!)!;
    const { requests } = await getMyRequests(USER_IDS.maya, { cursor: pagerCursor }, sql);
    expect(requests.every((request) => request.userId === USER_IDS.maya)).toBe(true);
    // A made-up cursor far in the future still only returns Maya's own requests.
    const future = encodeCursor({ at: '2999-01-01T00:00:00.000000Z', id: PAGER });
    const all = await getMyRequests(USER_IDS.maya, { cursor: decodeCursor(future)! }, sql);
    expect(all.requests.map((request) => request.userId)).toEqual(
      Array(all.requests.length).fill(USER_IDS.maya),
    );
  });

  it('counts the tabs in SQL, soft-deleted excluded', async () => {
    const counts = await getMyRequestCounts(PAGER, sql);
    const all = await expected();
    expect(counts).toEqual({
      all: all.length,
      pending: (await expected('pending')).length,
      approved: (await expected('approved')).length,
      rejected: 0,
      cancelled: 0, // TASK-036: counted, shown under All
    });
    expect(counts.all).toBe(45);
  });
});
