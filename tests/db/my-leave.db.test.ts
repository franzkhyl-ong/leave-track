import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getBalanceSummaries } from '@/lib/data/leave-balances';
import { getMyRequests, submitLeaveRequest } from '@/lib/data/leave-requests';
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
  it('returns Vacation, Sick and Unpaid in display order with the confirmed balances', async () => {
    const summaries = await getBalanceSummaries(USER_IDS.maya, sql);
    expect(summaries.map((summary) => summary.leaveType.name)).toEqual([
      'Vacation',
      'Sick',
      'Unpaid',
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
    const requests = await getMyRequests(USER_IDS.maya, {}, sql);
    expect(requests).toHaveLength(4);
    expect(requests.every((request) => request.userId === USER_IDS.maya)).toBe(true);
    const created = requests.map((request) => request.createdAt);
    expect(created).toEqual([...created].sort().reverse());
  });

  it('excludes soft-deleted requests', async () => {
    const requests = await getMyRequests(USER_IDS.liam, {}, sql);
    expect(requests.map((request) => request.reason)).not.toContain(
      'Duplicate of an earlier request',
    );
    expect(requests.every((request) => !request.isDeleted)).toBe(true);
  });

  it('filters by status and limits to the newest N', async () => {
    const approved = await getMyRequests(USER_IDS.maya, { status: 'approved' }, sql);
    expect(approved).toHaveLength(2);
    expect(approved.every((request) => request.status === 'approved')).toBe(true);
    const recent = await getMyRequests(USER_IDS.maya, { limit: 2 }, sql);
    expect(recent.map((request) => request.reason)).toEqual(['Family holiday', 'Flu']);
  });

  it('maps the view: leave type, days, decider, dates and timestamps', async () => {
    const [flu] = await getMyRequests(USER_IDS.maya, { status: 'approved', limit: 1 }, sql);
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
    const [appointment] = await getMyRequests(USER_IDS.aisha, { status: 'pending', limit: 1 }, sql);
    expect(appointment).toMatchObject({ reason: 'Appointment', endHalfDay: true, days: 0.5 });
  });
});
