import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ctoAuditInBatches, getCtoAudit } from '@/lib/data/cto-audit';
import { decideCtoClaim, submitCtoClaim } from '@/lib/data/cto-claims';
import { submitLeaveRequest } from '@/lib/data/leave-requests';
import { decideLeaveRequest, type ApproverIdentity } from '@/lib/data/team';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-048 — spending CTO only once earned, and HR's CTO record, against real Postgres. The rule is
 * allocateCto's: each leave from credits earned before it and valid through its last day,
 * soonest-to-expire first; pending CTO counts as spoken for at submit, approved only at approval.
 */

let db: TestDatabase;
let sql: postgres.Sql;
const daniel: ApproverIdentity = { id: USER_IDS.daniel, role: 'manager' };
const sofia: ApproverIdentity = { id: USER_IDS.sofia, role: 'manager' };

const credit = (userId: string, days: number, workedOn: string, reason = 'Worked extra') =>
  sql`insert into cto_credits (user_id, days, worked_on, reason, granted_by)
      values (${userId}, ${days}, ${workedOn}, ${reason}, ${USER_IDS.daniel})`;

const requestCto = (
  userId: string,
  startDate: string,
  endDate = startDate,
  halfDays: { startHalfDay?: boolean; endHalfDay?: boolean } = {},
) =>
  submitLeaveRequest(
    userId,
    {
      leaveTypeId: LEAVE_TYPE_IDS.cto,
      startDate,
      endDate,
      startHalfDay: halfDays.startHalfDay ?? false,
      endHalfDay: halfDays.endHalfDay ?? false,
      reason: 'Taking CTO',
    },
    sql,
  );

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
  await db.applySeed();
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

describe('earn before use at submit (AC1, AC2)', () => {
  it('CTO within your credits is requested like any leave', async () => {
    await credit(USER_IDS.liam, 1, '2027-01-04'); // usable to 4 Apr
    const { request } = await requestCto(USER_IDS.liam, '2027-02-01');
    expect(request).toMatchObject({ leaveTypeId: LEAVE_TYPE_IDS.cto, status: 'pending', days: 1 });
  });

  it('pending CTO is spoken for: a second request can’t count on the same credit', async () => {
    await expect(requestCto(USER_IDS.liam, '2027-02-02')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      message:
        'You have 0 days of CTO you can use on these dates — CTO must be earned before it’s taken',
    });
  });

  it('a credit can’t pay for leave before the day it was earned, or after its last day', async () => {
    await credit(USER_IDS.aisha, 1, '2027-03-10'); // usable 11 Mar – 10 Jun
    await expect(requestCto(USER_IDS.aisha, '2027-03-08')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(requestCto(USER_IDS.aisha, '2027-06-11')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(requestCto(USER_IDS.aisha, '2027-06-10')).resolves.toBeDefined();
  });

  it('says how much of the request the credits do cover', async () => {
    await credit(USER_IDS.tomas, 1.5, '2027-01-04');
    await expect(requestCto(USER_IDS.tomas, '2027-02-01', '2027-02-02')).rejects.toMatchObject({
      message: expect.stringMatching(/^You have 1\.5 days of CTO you can use on these dates/),
    });
    // A day and a half fits exactly.
    await expect(
      requestCto(USER_IDS.tomas, '2027-02-01', '2027-02-02', { endHalfDay: true }),
    ).resolves.toBeDefined();
  });

  it('nothing earned: refused, and nothing is written', async () => {
    const before = await sql`select count(*)::int as n from leave_requests`;
    await expect(requestCto(USER_IDS.grace, '2027-02-01')).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    expect(await sql`select count(*)::int as n from leave_requests`).toEqual(before);
  });
});

describe('earn before use at approval (AC1, AC2)', () => {
  it('approving CTO still covered by credits works and uses them', async () => {
    await credit(USER_IDS.hannah, 1, '2027-01-04');
    const { request } = await requestCto(USER_IDS.hannah, '2027-02-10');
    await expect(
      decideLeaveRequest(daniel, request.id, { decision: 'approve' }, sql),
    ).resolves.toMatchObject({
      status: 'approved',
      balance: null,
    });
  });

  it('refused (409) when earlier CTO approved since has used the credit — reject it instead', async () => {
    // Grace has no other credits (the seed gives Maya some).
    await credit(USER_IDS.grace, 1, '2027-01-04');
    const { request: later } = await requestCto(USER_IDS.grace, '2027-02-20');
    // Written directly: an earlier CTO day approved meanwhile, as another path might.
    const [earlier] = await sql<[{ id: string }]>`
      insert into leave_requests
        (user_id, leave_type_id, start_date, end_date, reason, status, decided_by, decided_at)
      values (${USER_IDS.grace}, ${LEAVE_TYPE_IDS.cto}, '2027-02-05', '2027-02-05', 'Earlier',
              'approved', ${USER_IDS.sofia}, now())
      returning id`;
    expect(earlier.id).toBeDefined();
    await expect(
      decideLeaveRequest(sofia, later.id, { decision: 'approve' }, sql),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message: expect.stringMatching(/Reject it instead/),
    });
    // Rejecting needs no credit.
    await expect(
      decideLeaveRequest(sofia, later.id, { decision: 'reject', reason: 'No CTO left' }, sql),
    ).resolves.toMatchObject({ status: 'rejected' });
  });

  it('an earlier-dated request can’t take a credit a later one counts on (code review)', async () => {
    const PAT = '00000000-0000-4000-8000-000000000097';
    await sql`
      insert into users (id, name, email, role, manager_id)
      values (${PAT}, 'Pat Two', 'pat.two@example.com', 'employee', ${USER_IDS.daniel})`;
    await credit(PAT, 1, '2027-01-04'); // one day of credit, usable to 4 Apr
    const { request: later } = await requestCto(PAT, '2027-03-10');
    // Earlier-dated, so allocation hands it the credit — and the later one would lose it.
    await expect(requestCto(PAT, '2027-03-05')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });

    // The same at approval: an earlier one that slipped in (written directly) can't be approved
    // once the later one has been.
    const [earlier] = await sql<[{ id: string }]>`
      insert into leave_requests (user_id, leave_type_id, start_date, end_date, reason)
      values (${PAT}, ${LEAVE_TYPE_IDS.cto}, '2027-03-05', '2027-03-05', 'Earlier')
      returning id`;
    await decideLeaveRequest(daniel, later.id, { decision: 'approve' }, sql);
    await expect(
      decideLeaveRequest(daniel, earlier.id, { decision: 'approve' }, sql),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('the TASK-045 stop-gap is gone: the database accepts CTO requests', async () => {
    const [{ exists }] = await sql<[{ exists: boolean }]>`
      select exists (select 1 from pg_trigger where tgname = 'leave_requests_no_credited') as exists`;
    expect(exists).toBe(false);
  });
});

describe('HR’s CTO record (AC3)', () => {
  it('lists credits — granted and from approved claims — and rejected claims, newest first', async () => {
    const approved = await submitCtoClaim(
      USER_IDS.noah,
      { days: 0.5, workedOn: '2027-01-09', reason: 'Saturday deploy' },
      sql,
      { today: '2027-01-20' },
    );
    await decideCtoClaim(
      { id: USER_IDS.sofia, role: 'manager' },
      approved.id,
      { decision: 'approve' },
      sql,
      {
        today: '2027-01-20',
      },
    );
    const rejected = await submitCtoClaim(
      USER_IDS.noah,
      { days: 1, workedOn: '2027-01-10', reason: 'Sunday on-call' },
      sql,
      { today: '2027-01-20' },
    );
    await decideCtoClaim(
      { id: USER_IDS.sofia, role: 'manager' },
      rejected.id,
      { decision: 'reject', reason: 'Covered by on-call pay' },
      sql,
      { today: '2027-01-20' },
    );

    const report = await getCtoAudit({ userId: USER_IDS.noah }, {}, sql);
    expect(report.entries.map((e) => [e.kind, e.days, e.workedOn, e.by.name])).toEqual([
      ['claim_rejected', 1, '2027-01-10', 'Sofia Lindqvist'],
      ['claim_approved', 0.5, '2027-01-09', 'Sofia Lindqvist'],
    ]);
    expect(report.entries[0]).toMatchObject({
      decisionReason: 'Covered by on-call pay',
      expiresOn: null,
    });
    expect(report.entries[1]).toMatchObject({ expiresOn: '2027-04-09' });
    expect(report.total).toBe(2);
  });

  it('filters by employee, pages with a cursor and counts in SQL; the batches match', async () => {
    const all = await getCtoAudit({}, {}, sql);
    const page1 = await getCtoAudit({}, { limit: 2 }, sql);
    expect(page1.entries.map((e) => e.id)).toEqual(all.entries.slice(0, 2).map((e) => e.id));
    expect(page1.total).toBe(all.total);
    const { decodeCursor } = await import('@/lib/validation/pagination');
    const page2 = await getCtoAudit(
      {},
      { limit: 2, cursor: decodeCursor(page1.nextCursor!)! },
      sql,
    );
    expect(page2.entries.map((e) => e.id)).toEqual(all.entries.slice(2, 4).map((e) => e.id));
    expect(page2.total).toBe(all.total);
    expect(page2.first).toBe(3);

    const batched: string[] = [];
    for await (const batch of ctoAuditInBatches({}, sql, 3))
      batched.push(...batch.map((e) => e.id));
    expect(batched).toEqual(all.entries.map((e) => e.id));
  });
});
