import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { runMonthlyAccrual } from '@/lib/data/accrual';
import { getCtoCredits } from '@/lib/data/cto';
import { getBalanceSummaries } from '@/lib/data/leave-balances';
import { submitLeaveRequest } from '@/lib/data/leave-requests';
import { setPolicies } from '@/lib/data/policies';
import { decideLeaveRequest } from '@/lib/data/team';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-045 — the CTO leave type and the credits ledger, against real Postgres (seeded from the
 * fixtures). Maya has two credits from Daniel: 0.5 day worked 20 Sep 2026 (usable to 20 Dec 2026)
 * and 1 day worked 30 Nov 2026 (usable to 28 Feb 2027). CTO is never accrued and never in
 * leave_balances; its balance comes from the ledger.
 */

let db: TestDatabase;
let sql: postgres.Sql;
const daniel = { id: USER_IDS.daniel, role: 'manager' as const };

const credit = (userId: string, days: number, workedOn: string, reason = 'Worked extra') =>
  sql`insert into cto_credits (user_id, days, worked_on, reason, granted_by)
      values (${userId}, ${days}, ${workedOn}, ${reason}, ${USER_IDS.daniel})
      returning id, expires_on::text as "expiresOn"`;

/**
 * A CTO leave request, standing in for TASK-048's spending: the database refuses CTO requests until
 * then (leave_requests_no_credited), so the helper lifts that one guard for its own insert only.
 */
async function ctoLeave(userId: string, day: string, status: 'pending' | 'approved') {
  return sql.begin(async (tx) => {
    await tx`alter table leave_requests disable trigger leave_requests_no_credited`;
    const [row] = await tx<[{ id: string }]>`
      insert into leave_requests
        (user_id, leave_type_id, start_date, end_date, reason, status, decided_by, decided_at)
      values (${userId}, ${LEAVE_TYPE_IDS.cto}, ${day}, ${day}, 'CTO day', ${status},
              ${status === 'approved' ? USER_IDS.daniel : null},
              ${status === 'approved' ? tx`now()` : null})
      returning id`;
    await tx`alter table leave_requests enable trigger leave_requests_no_credited`;
    return row.id;
  });
}

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
  await db.applySeed();
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

describe('the ledger (AC3, AC5)', () => {
  it('a credit can be used for 3 months after the day worked, month ends kept', async () => {
    const cases: Array<[string, string]> = [
      ['2027-01-15', '2027-04-15'],
      ['2026-11-30', '2027-02-28'], // no 30 Feb: the month's last day
      ['2027-12-31', '2028-03-31'],
      ['2027-11-30', '2028-02-29'], // a leap year
    ];
    for (const [workedOn, expiresOn] of cases) {
      const [row] = await credit(USER_IDS.liam, 0.5, workedOn);
      expect(row!.expiresOn).toBe(expiresOn);
    }
  });

  it('at least half a day, in half-day steps, at most 10; a reason is required', async () => {
    for (const days of [0, 0.25, 0.7, 10.5]) {
      await expect(credit(USER_IDS.liam, days, '2027-01-10')).rejects.toThrow(/check/);
    }
    // One credit per person per day worked (TASK-047), so each on its own day.
    for (const [index, days] of [0.5, 1, 1.5, 10].entries()) {
      await expect(credit(USER_IDS.liam, days, `2027-01-1${index}`)).resolves.toBeDefined();
    }
    await expect(credit(USER_IDS.liam, 1, '2027-01-10', '   ')).rejects.toThrow(/check/);
  });

  it('is a permanent record: no update, delete or truncate', async () => {
    await expect(sql`update cto_credits set days = 5`).rejects.toThrow(/permanent record/);
    await expect(sql`delete from cto_credits`).rejects.toThrow(/Hard delete is not allowed/);
    await expect(sql`truncate cto_credits`).rejects.toThrow(/Hard delete is not allowed/);
  });
});

describe('getCtoCredits — what can be used today (AC3, AC4)', () => {
  it('lists the credits soonest-to-expire first, with the available total and the next expiry', async () => {
    const summary = await getCtoCredits(USER_IDS.maya, sql, { today: '2026-12-10' });
    expect(
      summary.credits.map((c) => [c.workedOn, c.days, c.remaining, c.expiresOn, c.status]),
    ).toEqual([
      ['2026-09-20', 0.5, 0.5, '2026-12-20', 'active'],
      ['2026-11-30', 1, 1, '2027-02-28', 'active'],
    ]);
    expect(summary.available).toBe(1.5);
    expect(summary.nextExpiry).toEqual({ days: 0.5, expiresOn: '2026-12-20' });
    expect(summary.credits[0]!.grantedBy.name).toBe('Daniel Okafor');
  });

  it('a credit counts through its last day, then expires — and is never removed', async () => {
    expect((await getCtoCredits(USER_IDS.maya, sql, { today: '2026-12-20' })).available).toBe(1.5);
    const after = await getCtoCredits(USER_IDS.maya, sql, { today: '2026-12-21' });
    expect(after.available).toBe(1);
    expect(after.credits.map((c) => c.status)).toEqual(['expired', 'active']);
    expect(after.nextExpiry).toEqual({ days: 1, expiresOn: '2027-02-28' });
  });

  it('approved CTO leave uses the soonest-to-expire credits first; pending is never deducted', async () => {
    const noah = USER_IDS.noah;
    await credit(noah, 1, '2027-01-10'); // usable to 10 Apr
    await credit(noah, 0.5, '2026-12-01'); // usable to 1 Mar — used first
    await ctoLeave(noah, '2027-02-01', 'pending');
    let summary = await getCtoCredits(noah, sql, { today: '2027-01-20' });
    expect(summary.available).toBe(1.5);

    await ctoLeave(noah, '2027-02-02', 'approved');
    summary = await getCtoCredits(noah, sql, { today: '2027-01-20' });
    expect(summary.credits.map((c) => [c.workedOn, c.remaining, c.status])).toEqual([
      ['2026-12-01', 0, 'used'],
      ['2027-01-10', 0.5, 'active'],
    ]);
    expect(summary.available).toBe(0.5);
  });

  it('an expired credit can’t pay for leave after its last day (code review before validate)', async () => {
    const aisha = USER_IDS.aisha;
    await credit(aisha, 0.5, '2026-09-20'); // usable to 20 Dec 2026
    await credit(aisha, 1, '2026-11-30'); // usable to 28 Feb 2027
    // A 1-day leave after the first credit expired: only the second credit can pay for it.
    await ctoLeave(aisha, '2027-01-10', 'approved');
    const summary = await getCtoCredits(aisha, sql, { today: '2027-01-15' });
    expect(summary.credits.map((c) => [c.workedOn, c.remaining, c.status])).toEqual([
      ['2026-09-20', 0.5, 'expired'], // untouched — it couldn't pay for January
      ['2026-11-30', 0, 'used'],
    ]);
    expect(summary.available).toBe(0);
  });

  it('never counts anyone else’s credits or leave', async () => {
    const grace = await getCtoCredits(USER_IDS.grace, sql, { today: '2027-01-20' });
    expect(grace).toEqual({ available: 0, credits: [], nextExpiry: null });
  });
});

describe('CTO in balances — credited, never accrued (AC2, AC4)', () => {
  it('the balance summary shows CTO from the ledger, with no "as of" accrual', async () => {
    const summaries = await getBalanceSummaries(USER_IDS.maya, sql, { today: '2026-12-10' });
    const cto = summaries.find((s) => s.leaveType.id === LEAVE_TYPE_IDS.cto);
    expect(cto).toMatchObject({
      leaveType: { name: 'CTO', tracksBalance: false, credited: true },
      confirmed: 1.5,
      asOf: null,
      nextExpiry: { days: 0.5, expiresOn: '2026-12-20' },
    });
  });

  it('CTO can never have a leave_balances row', async () => {
    await expect(
      sql`insert into leave_balances (user_id, leave_type_id, balance)
          values (${USER_IDS.maya}, ${LEAVE_TYPE_IDS.cto}, 1)`,
    ).rejects.toThrow(/doesn't track a balance/);
  });

  it('approving CTO leave never touches leave_balances', async () => {
    const id = await ctoLeave(USER_IDS.hannah, '2027-03-03', 'pending');
    await decideLeaveRequest(daniel, id, { decision: 'approve' }, sql);
    const rows = await sql`
      select 1 from leave_balances
      where user_id = ${USER_IDS.hannah} and leave_type_id = ${LEAVE_TYPE_IDS.cto}`;
    expect(rows).toHaveLength(0);
  });

  it('the monthly accrual ignores CTO, even with a stray policy row', async () => {
    await sql`
      insert into leave_policies (user_id, leave_type_id, accrual_per_month)
      values (${USER_IDS.maya}, ${LEAVE_TYPE_IDS.cto}, 2)`;
    await runMonthlyAccrual({ at: new Date('2027-01-05T00:00:00Z') }, sql);
    const rows = await sql`
      select 1 from leave_balances where leave_type_id = ${LEAVE_TYPE_IDS.cto}`;
    expect(rows).toHaveLength(0);
  });

  it('HR can’t give CTO a monthly rate', async () => {
    await expect(
      setPolicies(
        [{ userId: USER_IDS.liam, leaveTypeId: LEAVE_TYPE_IDS.cto, rate: 1, expected: null }],
        USER_IDS.priya,
        sql,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('CTO can’t be requested yet (TASK-048 adds earn-before-use)', () => {
  it('the database refuses a CTO request, whatever path inserts it (code review)', async () => {
    await expect(
      sql`insert into leave_requests (user_id, leave_type_id, start_date, end_date, reason)
          values (${USER_IDS.liam}, ${LEAVE_TYPE_IDS.cto}, '2027-01-11', '2027-01-11', 'Sneaky')`,
    ).rejects.toThrow(/CTO can't be requested yet/);
    const [vacation] = await sql<[{ id: string }]>`
      insert into leave_requests (user_id, leave_type_id, start_date, end_date, reason)
      values (${USER_IDS.liam}, ${LEAVE_TYPE_IDS.vacation}, '2027-01-12', '2027-01-12', 'Fine')
      returning id`;
    await expect(
      sql`update leave_requests set leave_type_id = ${LEAVE_TYPE_IDS.cto} where id = ${vacation.id}`,
    ).rejects.toThrow(/CTO can't be requested yet/);
  });

  it('a credit for a day still to come isn’t usable yet (code review)', async () => {
    await credit(USER_IDS.tomas, 1, '2027-02-01');
    const before = await getCtoCredits(USER_IDS.tomas, sql, { today: '2027-01-20' });
    expect(before.available).toBe(0);
    expect(before.nextExpiry).toBeNull();
    expect((await getCtoCredits(USER_IDS.tomas, sql, { today: '2027-02-01' })).available).toBe(1);
  });

  it('submitting CTO is refused, and nothing is written', async () => {
    const before = await sql`select count(*)::int as n from leave_requests`;
    const error = await submitLeaveRequest(
      USER_IDS.maya,
      {
        leaveTypeId: LEAVE_TYPE_IDS.cto,
        startDate: '2027-01-11',
        endDate: '2027-01-11',
        startHalfDay: false,
        endHalfDay: false,
        reason: 'Using my CTO',
      },
      sql,
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'CTO can’t be requested yet',
    });
    expect(await sql`select count(*)::int as n from leave_requests`).toEqual(before);
  });
});
