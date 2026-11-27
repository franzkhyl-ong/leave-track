import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { getBalanceSummaries } from '@/lib/data/leave-balances';
import { submitLeaveRequest } from '@/lib/data/leave-requests';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { countLeaveDays } from '@/lib/utils/dates';
import { type LeaveRequestInput } from '@/lib/validation/leave-request';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-011 — submitLeaveRequest() against real Postgres (seeded from the fixtures).
 * Seeded state these cases rely on:
 *   Maya   — manager Daniel; Vacation 3 with 4 days pending (21–24 Dec 2026),
 *            Vacation 10–14 Aug 2026 approved, Unpaid 30 Sep 2026 rejected.
 *   Liam   — Vacation 9.75 with 3 days pending; a soft-deleted request 15–19 Jun 2026.
 *   Aisha  — Vacation 12.5, nothing pending.   Priya — HR admin, no manager.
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

const input = (fields: Partial<LeaveRequestInput>): LeaveRequestInput => ({
  leaveTypeId: LEAVE_TYPE_IDS.vacation,
  startDate: '2027-02-01',
  endDate: '2027-02-02',
  startHalfDay: false,
  endHalfDay: false,
  reason: 'Test request',
  ...fields,
});

const submit = (userId: string, fields: Partial<LeaveRequestInput> = {}) =>
  submitLeaveRequest(userId, input(fields), sql);

async function counts() {
  const [row] = await sql<[{ requests: string; audits: string }]>`
    select (select count(*) from leave_requests) as requests,
           (select count(*) from audit_log) as audits`;
  return { requests: Number(row.requests), audits: Number(row.audits) };
}

async function expectAppError(promise: Promise<unknown>, code: AppError['code']) {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
  return error as AppError;
}

describe('AC1 — a valid submission creates a pending request and notifies the manager', () => {
  it('stores a pending request with a submitted audit row, and names the manager', async () => {
    const result = await submit(USER_IDS.maya, {
      leaveTypeId: LEAVE_TYPE_IDS.sick,
      startDate: '2027-02-01',
      endDate: '2027-02-02',
    });

    expect(result.request).toMatchObject({ status: 'pending', days: 2 });
    expect(result.approver).toEqual({
      kind: 'manager',
      id: USER_IDS.daniel,
      name: 'Daniel Okafor',
    });
    expect(result.warning).toBeNull();

    const [row] = await sql`
      select user_id, status, decided_by, is_deleted from leave_requests
      where id = ${result.request.id}`;
    expect(row).toEqual({
      user_id: USER_IDS.maya,
      status: 'pending',
      decided_by: null,
      is_deleted: false,
    });
    const audits = await sql`
      select actor_id, action from audit_log where leave_request_id = ${result.request.id}`;
    expect(audits).toEqual([{ actor_id: USER_IDS.maya, action: 'submitted' }]);
  });

  it('routes a user without a manager to HR', async () => {
    const result = await submit(USER_IDS.priya, { startDate: '2027-02-08', endDate: '2027-02-08' });
    expect(result.approver).toEqual({ kind: 'hr' });
  });
});

describe('AC2 — end date before start date is rejected and no row is created', () => {
  it('rolls back completely when the database check fires (input that skipped validation)', async () => {
    const before = await counts();
    await expect(
      submit(USER_IDS.aisha, { startDate: '2027-03-10', endDate: '2027-03-09' }),
    ).rejects.toThrow(/leave_requests_date_order/);
    expect(await counts()).toEqual(before);
  });
});

describe('AC3 — over-balance warns but still submits', () => {
  it('saves the request and returns the shortfall', async () => {
    const result = await submit(USER_IDS.aisha, { startDate: '2027-03-01', endDate: '2027-03-13' });
    expect(result.request.status).toBe('pending');
    expect(result.warning).toEqual({ leaveTypeName: 'Vacation', requested: 13, remaining: 12.5 });
  });

  it('counts other pending requests against the balance', async () => {
    // Liam: 9.75 − 3 pending = 6.75 available.
    const first = await submit(USER_IDS.liam, { startDate: '2027-03-01', endDate: '2027-03-06' });
    expect(first.warning).toBeNull();
    const second = await submit(USER_IDS.liam, { startDate: '2027-03-08', endDate: '2027-03-08' });
    expect(second.warning).toEqual({ leaveTypeName: 'Vacation', requested: 1, remaining: 0.75 });
  });

  it('never warns for Unpaid, however long (US-08 AC2)', async () => {
    const result = await submit(USER_IDS.hannah, {
      leaveTypeId: LEAVE_TYPE_IDS.unpaid,
      startDate: '2027-06-01',
      endDate: '2027-06-30',
    });
    expect(result.warning).toBeNull();
  });
});

describe('TASK-018 AC2 — Unpaid is never blocked by a balance check (US-08)', () => {
  it('submits a month of Unpaid with an overdrawn Vacation and a stray Unpaid policy', async () => {
    // A user of its own, so no other test sees this state: Vacation overdrawn, and an Unpaid
    // policy HR set by mistake (allowed, and ignored).
    const [{ id: uma }] = await sql<[{ id: string }]>`
      insert into users (name, email, role, manager_id)
      values ('Uma Unpaid', 'uma.unpaid@example.com', 'employee', ${USER_IDS.sofia})
      returning id`;
    await sql`
      insert into leave_balances (user_id, leave_type_id, balance)
      values (${uma}, ${LEAVE_TYPE_IDS.vacation}, -4)`;
    await sql`
      insert into leave_policies (user_id, leave_type_id, accrual_per_month)
      values (${uma}, ${LEAVE_TYPE_IDS.unpaid}, 2)`;
    const vacationBefore = (await getBalanceSummaries(uma, sql)).find(
      (b) => b.leaveType.id === LEAVE_TYPE_IDS.vacation,
    )!;
    const balancesBefore = await sql`
      select leave_type_id, balance, updated_at from leave_balances
      where user_id = ${uma} order by leave_type_id`;

    const unpaid = await submit(uma, {
      leaveTypeId: LEAVE_TYPE_IDS.unpaid,
      startDate: '2028-01-03',
      endDate: '2028-01-31',
    });
    expect(unpaid.request.status).toBe('pending');
    expect(unpaid.warning).toBeNull();
    // Submitting writes no balance — not even an Unpaid row.
    expect(
      await sql`
        select leave_type_id, balance, updated_at from leave_balances
        where user_id = ${uma} order by leave_type_id`,
    ).toEqual(balancesBefore);

    // And the pending Unpaid days never count against Vacation's warning.
    const vacation = await submit(uma, {
      startDate: '2028-02-01',
      endDate: '2028-02-01',
    });
    expect(vacation.warning).toEqual({
      leaveTypeName: 'Vacation',
      requested: 1,
      remaining: vacationBefore.confirmed! - vacationBefore.pending,
    });
  });
});

describe('overlapping requests are rejected (product rule 2026-11-25)', () => {
  it('rejects overlap with a pending request and writes nothing', async () => {
    const before = await counts();
    const error = await expectAppError(
      submit(USER_IDS.maya, { startDate: '2026-12-24', endDate: '2026-12-27' }),
      'CONFLICT',
    );
    expect(error.message).toContain('21 Dec – 24 Dec 2026');
    expect(await counts()).toEqual(before);
  });

  it('rejects overlap with an approved request', async () => {
    await expectAppError(
      submit(USER_IDS.maya, { startDate: '2026-08-12', endDate: '2026-08-12' }),
      'CONFLICT',
    );
  });

  it('ignores rejected and soft-deleted requests (and allows past dates)', async () => {
    await submit(USER_IDS.maya, {
      leaveTypeId: LEAVE_TYPE_IDS.unpaid,
      startDate: '2026-09-30',
      endDate: '2026-09-30',
    });
    await submit(USER_IDS.liam, { startDate: '2026-06-16', endDate: '2026-06-16' });
  });

  it('only compares against the requester’s own requests', async () => {
    await submit(USER_IDS.grace, { startDate: '2026-12-21', endDate: '2026-12-24' });
  });

  it('lets a morning and an afternoon share a date, but not a full day', async () => {
    const day = { startDate: '2027-04-05', endDate: '2027-04-05' };
    await submit(USER_IDS.noah, { ...day, endHalfDay: true }); // morning
    await submit(USER_IDS.noah, { ...day, startHalfDay: true }); // afternoon
    await expectAppError(submit(USER_IDS.noah, day), 'CONFLICT');
  });

  it('lets a range ending at midday meet one starting that afternoon', async () => {
    await submit(USER_IDS.noah, {
      startDate: '2027-04-12',
      endDate: '2027-04-14',
      endHalfDay: true,
    });
    await submit(USER_IDS.noah, {
      startDate: '2027-04-14',
      endDate: '2027-04-16',
      startHalfDay: true,
    });
    await expectAppError(
      submit(USER_IDS.noah, { startDate: '2027-04-16', endDate: '2027-04-16', endHalfDay: true }),
      'CONFLICT',
    );
  });

  it('serialises concurrent submissions: a racing overlap waits, then gets 409', async () => {
    // A concurrent submission holds Tomás's row lock with an uncommitted overlapping
    // request. Without the lock, ours wouldn't see that row and would insert a duplicate.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let signalLocked!: () => void;
    const locked = new Promise<void>((resolve) => (signalLocked = resolve));
    const holder = sql.begin(async (tx) => {
      // Same lock mode as submitLeaveRequest — what a concurrent submission would hold.
      await tx`select id from users where id = ${USER_IDS.tomas} for no key update`;
      await tx`
        insert into leave_requests (user_id, leave_type_id, start_date, end_date, reason)
        values (${USER_IDS.tomas}, ${LEAVE_TYPE_IDS.vacation}, '2027-05-03', '2027-05-04', 'Racer')`;
      signalLocked();
      await gate;
    });
    await locked;

    const contender = submit(USER_IDS.tomas, { startDate: '2027-05-04', endDate: '2027-05-05' });
    await new Promise((resolve) => setTimeout(resolve, 250)); // let it reach the lock
    release();
    await holder;

    await expectAppError(contender, 'CONFLICT');
    const [{ count }] = await sql<[{ count: string }]>`
      select count(*) from leave_requests
      where user_id = ${USER_IDS.tomas} and start_date >= '2027-05-01'`;
    expect(Number(count)).toBe(1);
  });
});

describe('lock mode', () => {
  it('does not wait on unrelated inserts that reference the requester (FK key-share locks)', async () => {
    // An open transaction inserting a row with an FK to Aisha holds FOR KEY SHARE on her
    // users row. FOR UPDATE would queue behind it; FOR NO KEY UPDATE must not.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let signalHeld!: () => void;
    const held = new Promise<void>((resolve) => (signalHeld = resolve));
    const holder = sql
      .begin(async (tx) => {
        await tx`
          insert into leave_policies (user_id, leave_type_id, accrual_per_month)
          values (${USER_IDS.aisha}, ${LEAVE_TYPE_IDS.unpaid}, 0)`;
        signalHeld();
        await gate;
        throw new Error('rollback');
      })
      .catch(() => undefined);
    await held;

    const contender = submit(USER_IDS.aisha, { startDate: '2027-10-04', endDate: '2027-10-04' });
    const outcome = await Promise.race([
      contender.then(() => 'submitted'),
      new Promise((resolve) => setTimeout(() => resolve('blocked'), 2000)),
    ]);
    release();
    await holder;
    await contender;
    expect(outcome).toBe('submitted');
  });
});

describe('input the database must refuse', () => {
  it('rejects an unknown leave type', async () => {
    await expectAppError(
      submit(USER_IDS.aisha, { leaveTypeId: '10000000-0000-4000-8000-000000000099' }),
      'VALIDATION_ERROR',
    );
  });

  it('rejects a signed-in requester with no users row as 403 — re-login can’t fix it', async () => {
    await expectAppError(submit('00000000-0000-4000-8000-000000000999'), 'FORBIDDEN');
  });

  it('rejects a single day marked as both a morning and an afternoon', async () => {
    await expect(
      submit(USER_IDS.aisha, {
        startDate: '2027-07-01',
        endDate: '2027-07-01',
        startHalfDay: true,
        endHalfDay: true,
      }),
    ).rejects.toThrow(/leave_requests_single_day_half/);
  });
});

describe('leave_requests.days (generated) matches countLeaveDays()', () => {
  it.each([
    ['2027-08-02', '2027-08-02', false, false],
    ['2027-08-09', '2027-08-09', true, false],
    ['2027-08-13', '2027-08-16', false, false], // Fri–Mon: weekends count
    ['2027-08-23', '2027-08-27', true, true],
    ['2027-08-30', '2027-09-02', false, true],
  ])(
    '%s → %s (half start %s, half end %s)',
    async (startDate, endDate, startHalfDay, endHalfDay) => {
      const fields = { startDate, endDate, startHalfDay, endHalfDay };
      const { request } = await submit(USER_IDS.aisha, {
        ...fields,
        leaveTypeId: LEAVE_TYPE_IDS.unpaid,
      });
      expect(request.days).toBe(countLeaveDays(startDate, endDate, fields));
    },
  );
});
