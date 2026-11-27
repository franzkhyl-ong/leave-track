import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError, type ErrorCode } from '@/lib/api/errors';
import { getBalanceSummaries } from '@/lib/data/leave-balances';
import { submitLeaveRequest } from '@/lib/data/leave-requests';
import { decideLeaveRequest, getTeamRequests, type ApproverIdentity } from '@/lib/data/team';
import { LAST_ACCRUAL_AT, LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type LeaveRequestInput } from '@/lib/validation/leave-request';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-014 — approve / reject against real Postgres (seeded from the fixtures).
 * Org chart: Daniel manages Maya, Liam, Aisha, Tomás, Hannah. Sofia manages Noah, Grace.
 * Priya (HR), Daniel and Sofia have no manager → HR decides their requests.
 * Seeded balances (vacation, sick) are as of LAST_ACCRUAL_AT; nobody has an Unpaid row.
 * Each test submits its own requests on its own dates, so tests don't depend on each other.
 */

let db: TestDatabase;
let sql: postgres.Sql;

const daniel: ApproverIdentity = { id: USER_IDS.daniel, role: 'manager' };
const sofia: ApproverIdentity = { id: USER_IDS.sofia, role: 'manager' };
const priya: ApproverIdentity = { id: USER_IDS.priya, role: 'hr_admin' };
const APPROVE = { decision: 'approve' } as const;

beforeAll(async () => {
  db = await createTestDatabase({ max: 4 });
  sql = db.sql;
  await db.applySeed();
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

async function submit(userId: string, fields: Partial<LeaveRequestInput>) {
  const { request } = await submitLeaveRequest(
    userId,
    {
      leaveTypeId: LEAVE_TYPE_IDS.vacation,
      startDate: '2027-03-01',
      endDate: '2027-03-01',
      startHalfDay: false,
      endHalfDay: false,
      reason: 'Decision test',
      ...fields,
    },
    sql,
  );
  return request.id;
}

async function balanceRow(userId: string, leaveTypeId: string) {
  const [row] = await sql<{ balance: number; updatedAt: Date | null }[]>`
    select balance::float8 as balance, updated_at as "updatedAt"
    from leave_balances where user_id = ${userId} and leave_type_id = ${leaveTypeId}`;
  return row;
}

async function balancesOf(userId: string) {
  return sql<{ leaveTypeId: string; balance: number; updatedAt: Date | null }[]>`
    select leave_type_id as "leaveTypeId", balance::float8 as balance, updated_at as "updatedAt"
    from leave_balances where user_id = ${userId} order by leave_type_id`;
}

async function auditFor(requestId: string) {
  return sql<{ action: string; actorId: string }[]>`
    select action, actor_id as "actorId" from audit_log
    where leave_request_id = ${requestId} order by occurred_at, action desc`;
}

async function requestRow(requestId: string) {
  const [row] = await sql<
    {
      status: string;
      decidedBy: string | null;
      decidedAt: Date | null;
      decisionReason: string | null;
    }[]
  >`
    select status, decided_by as "decidedBy", decided_at as "decidedAt",
           decision_reason as "decisionReason"
    from leave_requests where id = ${requestId}`;
  return row;
}

async function expectAppError(promise: Promise<unknown>, code: ErrorCode) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

/** A refused decision changes nothing: still pending, no new audit row, balances as before. */
async function expectRefused(
  approver: ApproverIdentity,
  requestId: string,
  ownerId: string,
  code: ErrorCode = 'FORBIDDEN',
) {
  const balancesBefore = await balancesOf(ownerId);
  const auditBefore = await auditFor(requestId);
  await expectAppError(decideLeaveRequest(approver, requestId, APPROVE, sql), code);
  expect((await requestRow(requestId))?.status ?? 'missing').not.toBe('approved');
  expect(await auditFor(requestId)).toEqual(auditBefore);
  expect(await balancesOf(ownerId)).toEqual(balancesBefore);
}

describe('AC1 — approving a direct report’s pending request', () => {
  it('sets approved, decrements that balance by the stored days, and writes an audit row', async () => {
    // Maya: Vacation 3, Sick 6.64. Mon 5 – Wed 7 Jul, ending at midday → 2.5 days.
    const id = await submit(USER_IDS.maya, {
      startDate: '2027-07-05',
      endDate: '2027-07-07',
      endHalfDay: true,
    });
    const before = await balancesOf(USER_IDS.maya);

    const outcome = await decideLeaveRequest(daniel, id, APPROVE, sql);

    expect(outcome).toEqual({ requestId: id, status: 'approved', balance: 0.5 });
    const row = await requestRow(id);
    expect(row).toMatchObject({ status: 'approved', decidedBy: USER_IDS.daniel });
    expect(row?.decidedAt).toBeInstanceOf(Date);
    expect(row?.decisionReason).toBeNull();

    const vacation = await balanceRow(USER_IDS.maya, LEAVE_TYPE_IDS.vacation);
    expect(vacation?.balance).toBe(0.5);
    // "As of the last accrual" keeps meaning the accrual — decisions don't move it.
    expect(vacation?.updatedAt?.toISOString()).toBe(new Date(LAST_ACCRUAL_AT).toISOString());

    expect(await auditFor(id)).toEqual([
      { action: 'submitted', actorId: USER_IDS.maya },
      { action: 'approved', actorId: USER_IDS.daniel },
    ]);

    // US-08: only the request's own leave type changes.
    const after = await balancesOf(USER_IDS.maya);
    expect(after.filter((b) => b.leaveTypeId !== LEAVE_TYPE_IDS.vacation)).toEqual(
      before.filter((b) => b.leaveTypeId !== LEAVE_TYPE_IDS.vacation),
    );
  });

  it('leaves the request out of the pending queue and in the decider’s decided view', async () => {
    const id = await submit(USER_IDS.aisha, { startDate: '2027-07-12', endDate: '2027-07-12' });
    await decideLeaveRequest(daniel, id, APPROVE, sql);
    expect((await getTeamRequests(daniel, 'pending', sql)).map((r) => r.id)).not.toContain(id);
    expect((await getTeamRequests(daniel, 'decided', sql)).map((r) => r.id)).toContain(id);
  });
});

describe('AC2 — rejecting with a reason', () => {
  it('sets rejected with the reason, leaves balances alone, and writes an audit row', async () => {
    const id = await submit(USER_IDS.liam, { startDate: '2027-07-19', endDate: '2027-07-21' });
    const before = await balancesOf(USER_IDS.liam);

    const outcome = await decideLeaveRequest(
      daniel,
      id,
      { decision: 'reject', reason: 'Release week — can you move it?' },
      sql,
    );

    expect(outcome).toEqual({ requestId: id, status: 'rejected', balance: 9.75 });
    expect(await requestRow(id)).toMatchObject({
      status: 'rejected',
      decidedBy: USER_IDS.daniel,
      decisionReason: 'Release week — can you move it?',
    });
    expect(await balancesOf(USER_IDS.liam)).toEqual(before);
    expect(await auditFor(id)).toEqual([
      { action: 'submitted', actorId: USER_IDS.liam },
      { action: 'rejected', actorId: USER_IDS.daniel },
    ]);
  });
});

describe('AC3 — only requests in your queue can be decided (403)', () => {
  it('refuses another manager’s report, and that request was never in the queue', async () => {
    const noahs = await submit(USER_IDS.noah, { startDate: '2027-07-26', endDate: '2027-07-26' });
    expect((await getTeamRequests(daniel, 'pending', sql)).map((r) => r.id)).not.toContain(noahs);
    await expectRefused(daniel, noahs, USER_IDS.noah);
    // The right manager can.
    await decideLeaveRequest(sofia, noahs, APPROVE, sql);
  });

  it('refuses an employee, whatever the request', async () => {
    const id = await submit(USER_IDS.tomas, { startDate: '2027-07-27', endDate: '2027-07-27' });
    await expectRefused({ id: USER_IDS.maya, role: 'employee' }, id, USER_IDS.tomas);
  });

  it('refuses an unknown id with the same 403 (no existence leak)', async () => {
    await expectAppError(
      decideLeaveRequest(daniel, '00000000-0000-4000-8000-00000000dead', APPROVE, sql),
      'FORBIDDEN',
    );
  });

  it('refuses a soft-deleted request', async () => {
    const id = await submit(USER_IDS.hannah, { startDate: '2027-07-28', endDate: '2027-07-28' });
    await sql`update leave_requests set is_deleted = true where id = ${id}`;
    await expectRefused(daniel, id, USER_IDS.hannah);
  });

  it('refuses HR on someone who has a manager', async () => {
    const id = await submit(USER_IDS.aisha, { startDate: '2027-07-29', endDate: '2027-07-29' });
    await expectRefused(priya, id, USER_IDS.aisha);
  });

  it('never lets anyone decide their own request (#14)', async () => {
    const hrOwn = await submit(USER_IDS.priya, { startDate: '2027-08-02', endDate: '2027-08-02' });
    await expectRefused(priya, hrOwn, USER_IDS.priya);
    const managerOwn = await submit(USER_IDS.daniel, {
      startDate: '2027-08-03',
      endDate: '2027-08-03',
    });
    await expectRefused(daniel, managerOwn, USER_IDS.daniel);
  });
});

describe('HR decides for people with no manager (#13)', () => {
  it('lets HR approve a manager’s request and decrements the manager’s balance', async () => {
    const id = await submit(USER_IDS.daniel, { startDate: '2027-08-09', endDate: '2027-08-10' });
    const outcome = await decideLeaveRequest(priya, id, APPROVE, sql);
    expect(outcome).toEqual({ requestId: id, status: 'approved', balance: 9.25 }); // 11.25 − 2
    expect(await requestRow(id)).toMatchObject({ status: 'approved', decidedBy: USER_IDS.priya });
    expect(await auditFor(id)).toContainEqual({ action: 'approved', actorId: USER_IDS.priya });
  });
});

describe('decisions are made once (409)', () => {
  it('refuses a second decision and decrements the balance only once', async () => {
    const id = await submit(USER_IDS.tomas, { startDate: '2027-08-16', endDate: '2027-08-16' });
    await decideLeaveRequest(daniel, id, APPROVE, sql);
    const balance = await balanceRow(USER_IDS.tomas, LEAVE_TYPE_IDS.vacation);
    const audit = await auditFor(id);

    await expectAppError(decideLeaveRequest(daniel, id, APPROVE, sql), 'CONFLICT');
    await expectAppError(
      decideLeaveRequest(daniel, id, { decision: 'reject', reason: 'Too late' }, sql),
      'CONFLICT',
    );
    expect(await balanceRow(USER_IDS.tomas, LEAVE_TYPE_IDS.vacation)).toEqual(balance);
    expect(await auditFor(id)).toEqual(audit);
    expect((await requestRow(id))?.status).toBe('approved');
  });

  it('serialises concurrent decisions: a racing approval waits, then gets 409', async () => {
    // A concurrent decision holds the request's row lock with an uncommitted rejection. Without
    // the lock, ours would read "pending" and decide (and decrement) a second time.
    const id = await submit(USER_IDS.hannah, { startDate: '2027-08-23', endDate: '2027-08-23' });
    const before = await balanceRow(USER_IDS.hannah, LEAVE_TYPE_IDS.vacation);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let signalLocked!: () => void;
    const locked = new Promise<void>((resolve) => (signalLocked = resolve));
    const holder = sql.begin(async (tx) => {
      await tx`select id from leave_requests where id = ${id} for no key update`;
      await tx`
        update leave_requests
        set status = 'rejected', decided_by = ${USER_IDS.daniel}, decided_at = now(),
            decision_reason = 'Racer'
        where id = ${id}`;
      await tx`
        insert into audit_log (leave_request_id, actor_id, action)
        values (${id}, ${USER_IDS.daniel}, 'rejected')`;
      signalLocked();
      await gate;
    });
    await locked;

    const contender = decideLeaveRequest(daniel, id, APPROVE, sql);
    await new Promise((resolve) => setTimeout(resolve, 250)); // let it reach the lock
    release();
    await holder;

    await expectAppError(contender, 'CONFLICT');
    expect((await requestRow(id))?.status).toBe('rejected');
    expect(await balanceRow(USER_IDS.hannah, LEAVE_TYPE_IDS.vacation)).toEqual(before);
    expect((await auditFor(id)).filter((a) => a.action !== 'submitted')).toHaveLength(1);
  });
});

describe('TASK-018 AC1 — a decision touches only its own leave type (US-08)', () => {
  /** Every balance row in the database, keyed by user and type, read as exact text. */
  async function allBalances() {
    const rows = await sql<
      { userId: string; leaveTypeId: string; balance: string; updatedAt: Date | null }[]
    >`
      select user_id as "userId", leave_type_id as "leaveTypeId", balance::text as balance,
             updated_at as "updatedAt"
      from leave_balances`;
    return new Map(
      rows.map((row) => [
        `${row.userId}/${row.leaveTypeId}`,
        { balance: Number(row.balance), updatedAt: row.updatedAt?.toISOString() ?? null },
      ]),
    );
  }

  const MANAGER_PATH = { approver: daniel, requester: USER_IDS.aisha }; // Daniel's direct report
  const HR_PATH = { approver: priya, requester: USER_IDS.sofia }; // no manager → HR decides

  it.each([
    ['Vacation', 'a manager', MANAGER_PATH, LEAVE_TYPE_IDS.vacation, '2028-03-06', false, 3],
    ['Sick', 'a manager', MANAGER_PATH, LEAVE_TYPE_IDS.sick, '2028-03-13', false, 3],
    ['Vacation', 'HR', HR_PATH, LEAVE_TYPE_IDS.vacation, '2028-03-20', false, 3],
    ['Sick', 'HR', HR_PATH, LEAVE_TYPE_IDS.sick, '2028-03-27', false, 3],
    ['Sick (half day)', 'a manager', MANAGER_PATH, LEAVE_TYPE_IDS.sick, '2028-04-03', true, 0.5],
  ] as const)(
    'approving %s, decided by %s, changes only that balance',
    async (_, __, { approver, requester }, leaveTypeId, startDate, halfDay, days) => {
      const endDate = halfDay
        ? startDate
        : new Date(Date.parse(`${startDate}T00:00:00Z`) + 2 * 86_400_000)
            .toISOString()
            .slice(0, 10);
      const id = await submit(requester, {
        leaveTypeId,
        startDate,
        endDate,
        startHalfDay: halfDay,
        reason: 'US-08 independence',
      });
      const [stored] = await sql<[{ days: number }]>`
        select days::float8 as days from leave_requests where id = ${id}`;
      expect(stored.days).toBe(days);
      const before = await allBalances();

      await decideLeaveRequest(approver, id, APPROVE, sql);

      const after = await allBalances();
      const own = `${requester}/${leaveTypeId}`;
      expect(after.get(own)).toEqual({
        balance: Math.round(((before.get(own)?.balance ?? 0) - days) * 100) / 100,
        updatedAt: before.get(own)?.updatedAt ?? null, // a decision never moves "as of"
      });
      // Every other balance in the database — the requester's other types and everyone
      // else's — is exactly as it was, and no row appeared for Unpaid.
      after.delete(own);
      before.delete(own);
      expect(after).toEqual(before);
      expect(after.has(`${requester}/${LEAVE_TYPE_IDS.unpaid}`)).toBe(false);
    },
  );
});

describe('balances (US-08, product decisions 2026-11-26)', () => {
  it('never creates or changes a balance for Unpaid', async () => {
    const id = await submit(USER_IDS.tomas, {
      leaveTypeId: LEAVE_TYPE_IDS.unpaid,
      startDate: '2027-08-30',
      endDate: '2027-09-03',
    });
    const before = await balancesOf(USER_IDS.tomas);
    const outcome = await decideLeaveRequest(daniel, id, APPROVE, sql);
    expect(outcome.balance).toBeNull();
    expect(await balancesOf(USER_IDS.tomas)).toEqual(before);
    expect(await balanceRow(USER_IDS.tomas, LEAVE_TYPE_IDS.unpaid)).toBeUndefined();
  });

  it('allows approving over the balance — it goes negative', async () => {
    // Hannah: Vacation 1.5. A 3-day request leaves her 1.5 short.
    const id = await submit(USER_IDS.hannah, { startDate: '2027-09-06', endDate: '2027-09-08' });
    const queued = (await getTeamRequests(daniel, 'pending', sql)).find((r) => r.id === id);
    expect(queued?.balance).toBe(1.5);
    const outcome = await decideLeaveRequest(daniel, id, APPROVE, sql);
    expect(outcome.balance).toBe(-1.5);
    expect((await balanceRow(USER_IDS.hannah, LEAVE_TYPE_IDS.vacation))?.balance).toBe(-1.5);
  });

  it('creates a never-accrued row for a tracked type with no balance yet', async () => {
    const [newStarter] = await sql<[{ id: string }]>`
      insert into users (name, email, role, manager_id)
      values ('New Starter', 'new.starter@example.com', 'employee', ${USER_IDS.daniel})
      returning id`;
    const id = await submit(newStarter.id, { startDate: '2027-09-13', endDate: '2027-09-14' });
    const queued = (await getTeamRequests(daniel, 'pending', sql)).find((r) => r.id === id);
    expect(queued?.balance).toBe(0);

    const outcome = await decideLeaveRequest(daniel, id, APPROVE, sql);

    expect(outcome.balance).toBe(-2);
    expect(await balanceRow(newStarter.id, LEAVE_TYPE_IDS.vacation)).toEqual({
      balance: -2,
      updatedAt: null,
    });
    const vacation = (await getBalanceSummaries(newStarter.id, sql)).find(
      (b) => b.leaveType.id === LEAVE_TYPE_IDS.vacation,
    );
    expect(vacation).toMatchObject({ confirmed: -2, asOf: null });
  });
});

describe('queue balances — what the approver sees before deciding', () => {
  it('shows the requester’s own-type balance, and null for untracked types', async () => {
    const queue = await getTeamRequests(daniel, 'pending', sql);
    // Seeded: Tomás's pending Vacation (6.25 at seed time) and Hannah's pending Unpaid.
    const tomas = queue.find((r) => r.userId === USER_IDS.tomas && r.reason === 'Long weekend');
    const hannahUnpaid = queue.find(
      (r) => r.userId === USER_IDS.hannah && r.leaveTypeId === LEAVE_TYPE_IDS.unpaid,
    );
    const tomasVacation = await balanceRow(USER_IDS.tomas, LEAVE_TYPE_IDS.vacation);
    expect(tomas?.balance).toBe(tomasVacation?.balance);
    expect(hannahUnpaid?.balance).toBeNull();
  });
});
