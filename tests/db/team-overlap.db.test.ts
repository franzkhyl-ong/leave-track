import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  countAttention,
  getTeamRequests,
  getTeamSummary,
  type ApproverIdentity,
} from '@/lib/data/team';
import { urgencyLabels } from '@/lib/utils/urgency';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type LeaveStatus } from '@/lib/types/domain';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-042 AC1–AC2 — coverage and urgency on the approval queue, against real Postgres.
 * Daniel manages Maya, Liam, Aisha, Tomás, Hannah; Sofia manages Noah and Grace; Priya is HR.
 * Overlaps are in March 2028, where the seed has nothing.
 */

let db: TestDatabase;
let sql: postgres.Sql;
const ids: Record<string, string> = {};
const LEAVER = '00000000-0000-4000-8000-000000000099';
const daniel: ApproverIdentity = { id: USER_IDS.daniel, role: 'manager' };
const priya: ApproverIdentity = { id: USER_IDS.priya, role: 'hr_admin' };

async function leave(
  key: string,
  userId: string,
  startDate: string,
  endDate: string,
  status: LeaveStatus,
  { deleted = false, createdAt = null as string | null } = {},
) {
  const decided = status === 'approved' || status === 'rejected';
  const [row] = await sql<{ id: string }[]>`
    insert into leave_requests
      (user_id, leave_type_id, start_date, end_date, reason, status, decided_by, decided_at,
       decision_reason, cancelled_by, cancelled_at, is_deleted, created_at)
    values
      (${userId}, ${LEAVE_TYPE_IDS.unpaid}, ${startDate}, ${endDate}, 'Overlap test', ${status},
       ${decided ? USER_IDS.daniel : null}, ${decided ? sql`now()` : null},
       ${status === 'rejected' ? 'Clash' : null},
       ${status === 'cancelled' ? userId : null}, ${status === 'cancelled' ? sql`now()` : null},
       ${deleted}, coalesce(${createdAt}::timestamptz, now()))
    returning id`;
  ids[key] = row!.id;
}

const pendingFor = async (approver: ApproverIdentity, key: string) =>
  (await getTeamRequests(approver, 'pending', sql)).find((r) => r.id === ids[key]);

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
  await db.applySeed();
  await sql`
    insert into users (id, name, email, role, manager_id, deactivated_at)
    values (${LEAVER}, 'Lena Left', 'lena.left@example.com', 'employee', ${USER_IDS.daniel}, now())`;

  // The request under review: Maya, 10–12 March 2028.
  await leave('maya', USER_IDS.maya, '2028-03-10', '2028-03-12', 'pending');
  await leave('liamApproved', USER_IDS.liam, '2028-03-11', '2028-03-11', 'approved');
  await leave('aishaPending', USER_IDS.aisha, '2028-03-12', '2028-03-14', 'pending');
  await leave('hannahTouching', USER_IDS.hannah, '2028-03-09', '2028-03-10', 'approved');
  await leave('danielOwn', USER_IDS.daniel, '2028-03-10', '2028-03-10', 'approved');
  // Never counted:
  await leave('tomasAfter', USER_IDS.tomas, '2028-03-13', '2028-03-13', 'approved');
  await leave('hannahBefore', USER_IDS.hannah, '2028-03-01', '2028-03-08', 'approved');
  await leave('noahOtherTeam', USER_IDS.noah, '2028-03-11', '2028-03-11', 'approved');
  await leave('leaver', LEAVER, '2028-03-11', '2028-03-11', 'approved');
  await leave('aishaCancelled', USER_IDS.aisha, '2028-03-10', '2028-03-10', 'cancelled');
  await leave('tomasRejected', USER_IDS.tomas, '2028-03-11', '2028-03-11', 'rejected');
  await leave('tomasDeleted', USER_IDS.tomas, '2028-03-12', '2028-03-12', 'approved', {
    deleted: true,
  });
  await leave('mayaOwnOther', USER_IDS.maya, '2028-03-11', '2028-03-11', 'approved');
  // HR's queue: Daniel (no manager) pending on the same days.
  await leave('danielPending', USER_IDS.daniel, '2028-03-11', '2028-03-11', 'pending');
  // HR's own leave on those days: a team-style overlap would show it as "You" — it mustn't.
  await leave('priyaOwn', USER_IDS.priya, '2028-03-11', '2028-03-11', 'approved');
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

describe('overlaps on a manager’s pending queue (AC1)', () => {
  it('names the other reports and "You" off on overlapping dates, approved and pending', async () => {
    const request = await pendingFor(daniel, 'maya');
    expect(
      request?.overlaps.map((o) => [o.isYou ? 'You' : o.name, o.status, o.startDate, o.endDate]),
    ).toEqual([
      ['Hannah Kim', 'approved', '2028-03-09', '2028-03-10'],
      ['You', 'approved', '2028-03-10', '2028-03-10'],
      // Daniel's own pending leave counts too: he may be off as well.
      ['You', 'pending', '2028-03-11', '2028-03-11'],
      ['Liam Chen', 'approved', '2028-03-11', '2028-03-11'],
      ['Aisha Bello', 'pending', '2028-03-12', '2028-03-14'],
    ]);
  });

  it('never another team’s, a leaver’s, the requester’s own, or cancelled, rejected and deleted leave', async () => {
    const names = (await pendingFor(daniel, 'maya'))?.overlaps.map((o) => o.userId) ?? [];
    expect(names).not.toContain(USER_IDS.noah);
    expect(names).not.toContain(LEAVER);
    expect(names).not.toContain(USER_IDS.maya);
    expect(names).not.toContain(USER_IDS.tomas);
    expect(names.filter((id) => id === USER_IDS.aisha)).toHaveLength(1); // the pending one only
  });

  it('HR’s queue and decided requests carry no overlaps', async () => {
    expect((await pendingFor(priya, 'danielPending'))?.overlaps).toEqual([]);
    const decided = await getTeamRequests(daniel, 'decided', sql);
    expect(decided.length).toBeGreaterThan(0);
    for (const request of decided) expect(request.overlaps).toEqual([]);
  });
});

describe('urgency in Philippine days (AC2)', () => {
  // Manila's "today" is passed in (as the page passes todayISO()), so the clock is pinned.
  const on = async (key: string, today: string) =>
    (await getTeamRequests(daniel, 'pending', sql, { today })).find((r) => r.id === ids[key]);

  it('counts waiting from the Manila day it was submitted, not the UTC day', async () => {
    // 23:30 on the 9th in Manila (15:30 UTC) and 00:30 on the 10th (16:30 UTC, still the 9th in UTC).
    await leave('lateNinth', USER_IDS.liam, '2028-04-03', '2028-04-03', 'pending', {
      createdAt: '2028-03-09T15:30:00Z',
    });
    await leave('earlyTenth', USER_IDS.liam, '2028-04-04', '2028-04-04', 'pending', {
      createdAt: '2028-03-09T16:30:00Z',
    });
    expect((await on('lateNinth', '2028-03-10'))?.waitingDays).toBe(1);
    expect((await on('earlyTenth', '2028-03-10'))?.waitingDays).toBe(0);
    expect((await on('lateNinth', '2028-03-14'))?.waitingDays).toBe(5);
  });

  it('counts days to the start from Manila’s today: tomorrow 1, today 0, started negative', async () => {
    expect((await on('maya', '2028-03-09'))?.startsInDays).toBe(1);
    expect((await on('maya', '2028-03-10'))?.startsInDays).toBe(0);
    expect((await on('maya', '2028-03-12'))?.startsInDays).toBe(-2);
  });
});

describe('what needs attention, counted (TASK-043 AC1–AC2)', () => {
  const TODAY = '2028-03-09';
  const sofia: ApproverIdentity = { id: USER_IDS.sofia, role: 'manager' };

  it('counts exactly the cards whose badges show — one definition, the queue’s own scope', async () => {
    // On the threshold: submitted noon on the 6th (exactly 3 Manila days), and 00:30 on the 7th
    // in Manila — still the 6th in UTC, so a UTC count would wrongly call it 3 days.
    await leave('exactlyThree', USER_IDS.aisha, '2028-05-01', '2028-05-01', 'pending', {
      createdAt: '2028-03-06T04:00:00Z',
    });
    await leave('justAfterMidnight', USER_IDS.tomas, '2028-05-02', '2028-05-02', 'pending', {
      createdAt: '2028-03-06T16:30:00Z',
    });
    const cards = await getTeamRequests(daniel, 'pending', sql, { today: TODAY });
    expect(cards.find((c) => c.id === ids.exactlyThree)?.waitingDays).toBe(3);
    expect(cards.find((c) => c.id === ids.justAfterMidnight)?.waitingDays).toBe(2);
    for (const approver of [daniel, sofia, priya]) {
      const cards = await getTeamRequests(approver, 'pending', sql, { today: TODAY });
      const counts = await countAttention(approver, sql, { today: TODAY });
      expect(counts.pendingCount).toBe(cards.length);
      expect(counts.waitingCount).toBe(cards.filter((c) => urgencyLabels(c).waiting).length);
      expect(counts.soonCount).toBe(cards.filter((c) => urgencyLabels(c).starts).length);
    }
  });

  it('counts on the pinned day, and never another team’s or deleted requests', async () => {
    // On 9 March 2028, Maya's 10–12 March starts tomorrow; seeded requests have waited for months.
    const before = await countAttention(daniel, sql, { today: TODAY });
    expect(before.soonCount).toBeGreaterThanOrEqual(1);
    expect(before.waitingCount).toBeGreaterThanOrEqual(1);
    // Sofia's report, and a deleted one on Daniel's team — both starting tomorrow, both old.
    await leave('noahSoon', USER_IDS.noah, '2028-03-10', '2028-03-10', 'pending', {
      createdAt: '2028-01-01T00:00:00Z',
    });
    await leave('liamSoonDeleted', USER_IDS.liam, '2028-03-10', '2028-03-10', 'pending', {
      deleted: true,
      createdAt: '2028-01-01T00:00:00Z',
    });
    expect(await countAttention(daniel, sql, { today: TODAY })).toEqual(before);
    const sofias = await countAttention(sofia, sql, { today: TODAY });
    expect(sofias.soonCount).toBeGreaterThanOrEqual(1);
  });

  it('the manager dashboard summary carries the counts', async () => {
    const summary = await getTeamSummary(
      USER_IDS.daniel,
      { from: '2028-03-06', to: '2028-03-12' },
      sql,
      { today: TODAY },
    );
    expect(summary).toMatchObject(await countAttention(daniel, sql, { today: TODAY }));
  });
});
