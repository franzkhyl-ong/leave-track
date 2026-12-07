import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { getAuditReport } from '@/lib/data/audit';
import { getBalanceSummaries } from '@/lib/data/leave-balances';
import {
  cancelLeaveRequest,
  getMyRequestCounts,
  submitLeaveRequest,
} from '@/lib/data/leave-requests';
import { decideLeaveRequest, getTeamCalendar, getTeamRequests } from '@/lib/data/team';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type LeaveRequestInput } from '@/lib/validation/leave-request';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-036 — cancelling a pending request, against real Postgres (seeded from the fixtures).
 * Daniel manages Maya, Liam, Aisha, Tomás, Hannah; Sofia manages Noah and Grace.
 */

let db: TestDatabase;
let sql: postgres.Sql;

beforeAll(async () => {
  db = await createTestDatabase({ max: 4 });
  sql = db.sql;
  await db.applySeed();
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

async function submit(userId: string, fields: Partial<LeaveRequestInput> = {}) {
  const { request } = await submitLeaveRequest(
    userId,
    {
      leaveTypeId: LEAVE_TYPE_IDS.vacation,
      startDate: '2027-06-07',
      endDate: '2027-06-08',
      startHalfDay: false,
      endHalfDay: false,
      reason: 'Cancel test',
      ...fields,
    },
    sql,
  );
  return request.id;
}

const row = async (id: string) => {
  const [found] = await sql<
    { status: string; cancelledBy: string | null; decidedBy: string | null; isDeleted: boolean }[]
  >`select status, cancelled_by as "cancelledBy", decided_by as "decidedBy",
           is_deleted as "isDeleted"
      from leave_requests where id = ${id}`;
  return found;
};
const auditFor = (id: string) =>
  sql<{ action: string; actorId: string }[]>`
    select action, actor_id as "actorId" from audit_log
     where leave_request_id = ${id} order by occurred_at, id`;

const storedBalances = (userId: string) =>
  sql<{ leaveTypeId: string; balance: string }[]>`
    select leave_type_id as "leaveTypeId", balance::text as balance
      from leave_balances where user_id = ${userId} order by leave_type_id`;

/** Until another session of this test database is waiting on a lock (5 s at most). */
async function waitUntilBlockedOnLock() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const [row] = await sql<[{ waiting: number }]>`
      select count(*)::int as waiting from pg_stat_activity
       where datname = current_database() and wait_event_type = 'Lock'`;
    if (row.waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('The cancel never waited on the row lock');
}

async function expectAppError(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

describe('cancelLeaveRequest (TASK-036)', () => {
  it('AC2: cancels the requester’s pending request with a cancelled audit row — never deleted', async () => {
    const id = await submit(USER_IDS.maya, { startDate: '2027-06-07', endDate: '2027-06-08' });
    const outcome = await cancelLeaveRequest(USER_IDS.maya, id, sql);
    expect(outcome).toMatchObject({ requestId: id, status: 'cancelled' });
    expect(await row(id)).toEqual({
      status: 'cancelled',
      cancelledBy: USER_IDS.maya,
      decidedBy: null,
      isDeleted: false,
    });
    expect(await auditFor(id)).toEqual([
      { action: 'submitted', actorId: USER_IDS.maya },
      { action: 'cancelled', actorId: USER_IDS.maya },
    ]);
  });

  it('AC3: someone else’s, an unknown or a soft-deleted request → 403, and nothing changes', async () => {
    const mayas = await submit(USER_IDS.maya, { startDate: '2027-06-14', endDate: '2027-06-14' });
    for (const other of [USER_IDS.liam, USER_IDS.daniel, USER_IDS.priya]) {
      await expectAppError(cancelLeaveRequest(other, mayas, sql), 'FORBIDDEN');
    }
    await expectAppError(
      cancelLeaveRequest(USER_IDS.maya, '00000000-0000-4000-8000-0000000fffff', sql),
      'FORBIDDEN',
    );
    const deleted = await submit(USER_IDS.maya, { startDate: '2027-06-15', endDate: '2027-06-15' });
    await sql`update leave_requests set is_deleted = true where id = ${deleted}`;
    await expectAppError(cancelLeaveRequest(USER_IDS.maya, deleted, sql), 'FORBIDDEN');
    expect((await row(mayas))?.status).toBe('pending');
    expect(await auditFor(mayas)).toHaveLength(1);
  });

  it('AC3: an approved or rejected request → 409', async () => {
    const approved = await submit(USER_IDS.liam, {
      startDate: '2027-06-21',
      endDate: '2027-06-21',
    });
    await decideLeaveRequest(
      { id: USER_IDS.daniel, role: 'manager' },
      approved,
      { decision: 'approve' },
      sql,
    );
    const rejected = await submit(USER_IDS.liam, {
      startDate: '2027-06-22',
      endDate: '2027-06-22',
    });
    await decideLeaveRequest(
      { id: USER_IDS.daniel, role: 'manager' },
      rejected,
      { decision: 'reject', reason: 'Cover' },
      sql,
    );
    await expectAppError(cancelLeaveRequest(USER_IDS.liam, approved, sql), 'CONFLICT');
    await expectAppError(cancelLeaveRequest(USER_IDS.liam, rejected, sql), 'CONFLICT');
    expect((await row(approved))?.status).toBe('approved');
  });

  it('cancelling twice succeeds with the same outcome and one audit row (#59: a retry)', async () => {
    const id = await submit(USER_IDS.aisha, { startDate: '2027-06-28', endDate: '2027-06-28' });
    const first = await cancelLeaveRequest(USER_IDS.aisha, id, sql);
    const again = await cancelLeaveRequest(USER_IDS.aisha, id, sql);
    expect(again).toEqual(first);
    expect((await auditFor(id)).filter((entry) => entry.action === 'cancelled')).toHaveLength(1);
  });

  it('AC4: a cancel racing an approval waits on the row lock, then gets 409; balances unchanged', async () => {
    const id = await submit(USER_IDS.hannah, { startDate: '2027-07-05', endDate: '2027-07-06' });
    const balances = await storedBalances(USER_IDS.hannah);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let signalLocked!: () => void;
    const locked = new Promise<void>((resolve) => (signalLocked = resolve));
    // The manager's approval holds the row lock, uncommitted. Without the lock the cancel would
    // read "pending" and cancel an approved request.
    const holder = sql.begin(async (tx) => {
      await tx`select id from leave_requests where id = ${id} for no key update`;
      await tx`
        update leave_requests
        set status = 'approved', decided_by = ${USER_IDS.daniel}, decided_at = now()
        where id = ${id}`;
      await tx`
        insert into audit_log (leave_request_id, actor_id, action)
        values (${id}, ${USER_IDS.daniel}, 'approved')`;
      signalLocked();
      await gate;
    });
    await locked;

    const contender = cancelLeaveRequest(USER_IDS.hannah, id, sql);
    // Proof it really waits on the lock (a fixed sleep could let it read the committed row and
    // pass without ever blocking — code review).
    await waitUntilBlockedOnLock();
    release();
    await holder;

    await expectAppError(contender, 'CONFLICT');
    expect((await row(id))?.status).toBe('approved');
    expect((await auditFor(id)).map((entry) => entry.action)).toEqual(['submitted', 'approved']);
    // The stored balance rows: the cancel moved none (the racing approval is a raw update here).
    expect(await storedBalances(USER_IDS.hannah)).toEqual(balances);
  });

  it('…and an approval after a cancel gets 409', async () => {
    const id = await submit(USER_IDS.tomas, { startDate: '2027-07-12', endDate: '2027-07-12' });
    await cancelLeaveRequest(USER_IDS.tomas, id, sql);
    await expectAppError(
      decideLeaveRequest(
        { id: USER_IDS.daniel, role: 'manager' },
        id,
        { decision: 'approve' },
        sql,
      ),
      'CONFLICT',
    );
  });

  it('AC5: leaves the queue and the pending counts, stops counting as pending days, frees the dates', async () => {
    const dates = { startDate: '2027-07-19', endDate: '2027-07-21' };
    const before = await getBalanceSummaries(USER_IDS.maya, sql);
    const id = await submit(USER_IDS.maya, dates);
    const pendingVacation = (summaries: typeof before) =>
      summaries.find((balance) => balance.leaveType.id === LEAVE_TYPE_IDS.vacation)?.pending;
    expect(pendingVacation(await getBalanceSummaries(USER_IDS.maya, sql))).toBe(
      pendingVacation(before)! + 3,
    );
    const countsBefore = await getMyRequestCounts(USER_IDS.maya, sql);

    await cancelLeaveRequest(USER_IDS.maya, id, sql);

    const queue = await getTeamRequests({ id: USER_IDS.daniel, role: 'manager' }, 'pending', sql);
    expect(queue.map((request) => request.id)).not.toContain(id);
    const decided = await getTeamRequests({ id: USER_IDS.daniel, role: 'manager' }, 'decided', sql);
    expect(decided.map((request) => request.id)).not.toContain(id); // not anyone's decision
    expect(pendingVacation(await getBalanceSummaries(USER_IDS.maya, sql))).toBe(
      pendingVacation(before),
    );
    const counts = await getMyRequestCounts(USER_IDS.maya, sql);
    expect(counts.pending).toBe(countsBefore.pending - 1);
    expect(counts.cancelled).toBe(countsBefore.cancelled + 1);
    expect(counts.all).toBe(countsBefore.all); // still in My requests, under All
    const calendar = await getTeamCalendar(
      USER_IDS.daniel,
      { from: '2027-07-01', to: '2027-07-31' },
      sql,
    );
    expect(calendar.map((request) => request.id)).not.toContain(id);
    // The same dates can be asked for again.
    await expect(submit(USER_IDS.maya, dates)).resolves.toEqual(expect.any(String));
  });

  it('AC2: the audit report shows the cancellation, by the employee', async () => {
    const id = await submit(USER_IDS.liam, { startDate: '2027-08-02', endDate: '2027-08-02' });
    await cancelLeaveRequest(USER_IDS.liam, id, sql);
    const report = await getAuditReport({ userId: USER_IDS.liam }, {}, sql);
    const cancelled = report.entries.find(
      (entry) => entry.request.id === id && entry.action === 'cancelled',
    );
    expect(cancelled).toMatchObject({
      actor: { id: USER_IDS.liam },
      request: { status: 'cancelled', decider: null },
    });
  });
});
