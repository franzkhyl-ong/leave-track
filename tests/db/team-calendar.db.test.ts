import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getMyCalendar, getReviewCalendar, getTeamCalendar } from '@/lib/data/team';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type LeaveStatus } from '@/lib/types/domain';
import { monthRange } from '@/lib/utils/dates';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-035 AC1 — the team calendar's query against real Postgres (seeded from the fixtures).
 * Daniel manages Maya, Liam, Aisha, Tomás, Hannah; Sofia manages Noah and Grace; Priya (HR) has
 * no reports. Everything here is in March 2027 or next to it, where the seed has nothing.
 */

let db: TestDatabase;
let sql: postgres.Sql;
const ids: Record<string, string> = {};
const LEAVER = '00000000-0000-4000-8000-000000000099';
const FORMER_MANAGER = '00000000-0000-4000-8000-000000000098';

async function leave(
  key: string,
  userId: string,
  startDate: string,
  endDate: string,
  status: LeaveStatus,
  { deleted = false, decider = USER_IDS.daniel } = {},
) {
  const [row] = await sql<{ id: string }[]>`
    insert into leave_requests
      (user_id, leave_type_id, start_date, end_date, reason, status, decided_by, decided_at,
       decision_reason, is_deleted)
    values
      (${userId}, ${LEAVE_TYPE_IDS.vacation}, ${startDate}, ${endDate}, 'Calendar test', ${status},
       ${status === 'pending' ? null : decider}, ${status === 'pending' ? null : sql`now()`},
       ${status === 'rejected' ? 'Clash' : null}, ${deleted})
    returning id`;
  ids[key] = row!.id;
}

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
  await db.applySeed();
  // A leaver who was on Daniel's team: current staff only (rule 7).
  await sql`
    insert into users (id, name, email, role, manager_id, deactivated_at)
    values (${LEAVER}, 'Lena Left', 'lena.left@example.com', 'employee', ${USER_IDS.daniel}, now())`;

  await leave('mayaApproved', USER_IDS.maya, '2027-03-10', '2027-03-12', 'approved');
  await leave('liamPending', USER_IDS.liam, '2027-03-15', '2027-03-15', 'pending');
  await leave('aishaRejected', USER_IDS.aisha, '2027-03-16', '2027-03-16', 'rejected');
  await leave('tomasDeleted', USER_IDS.tomas, '2027-03-17', '2027-03-17', 'approved', {
    deleted: true,
  });
  await leave('leaver', LEAVER, '2027-03-18', '2027-03-18', 'approved');
  await leave('hannahIntoMarch', USER_IDS.hannah, '2027-02-26', '2027-03-02', 'approved');
  await leave('hannahOutOfMarch', USER_IDS.hannah, '2027-03-30', '2027-04-02', 'pending');
  await leave('mayaFebruary', USER_IDS.maya, '2027-02-20', '2027-02-28', 'approved');
  await leave('noahSofia', USER_IDS.noah, '2027-03-10', '2027-03-11', 'approved', {
    decider: USER_IDS.sofia,
  });
  // TASK-039: the manager's own leave (Daniel has no manager: HR decides it).
  await leave('danielOwn', USER_IDS.daniel, '2027-03-22', '2027-03-22', 'pending');
  await leave('danielOwnRejected', USER_IDS.daniel, '2027-03-23', '2027-03-23', 'rejected', {
    decider: USER_IDS.priya,
  });
  // TASK-040: people HR reviews (no manager) — Sofia (a manager), HR's own, and a manager who left.
  await leave('sofiaOwn', USER_IDS.sofia, '2027-03-24', '2027-03-25', 'approved', {
    decider: USER_IDS.priya,
  });
  await leave('priyaOwn', USER_IDS.priya, '2027-03-26', '2027-03-26', 'pending');
  await sql`
    insert into users (id, name, email, role, manager_id, deactivated_at)
    values (${FORMER_MANAGER}, 'Fiona Former', 'fiona.former@example.com', 'manager', null, now())`;
  await leave('formerManager', FORMER_MANAGER, '2027-03-29', '2027-03-29', 'approved', {
    decider: USER_IDS.priya,
  });
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

const calendar = async (managerId: string, month: string) =>
  (await getTeamCalendar(managerId, monthRange(month), sql)).map((request) => request.id);

describe('getTeamCalendar (TASK-035)', () => {
  it('shows the manager’s current reports’ approved and pending leave in the month, and their own, by start date', async () => {
    expect(await calendar(USER_IDS.daniel, '2027-03')).toEqual([
      ids.hannahIntoMarch,
      ids.mayaApproved,
      ids.liamPending,
      ids.danielOwn, // TASK-039: whether the team is covered includes the manager
      ids.hannahOutOfMarch,
    ]);
  });

  it('never shows another team’s leave (rule 1)', async () => {
    const daniels = await calendar(USER_IDS.daniel, '2027-03');
    expect(daniels).not.toContain(ids.noahSofia);
    expect(await calendar(USER_IDS.sofia, '2027-03')).toEqual([ids.noahSofia, ids.sofiaOwn]);
  });

  it('leaves out rejected, soft-deleted and leavers’ requests', async () => {
    const daniels = await calendar(USER_IDS.daniel, '2027-03');
    for (const key of ['aishaRejected', 'tomasDeleted', 'leaver']) {
      expect(daniels).not.toContain(ids[key]);
    }
  });

  it('includes leave crossing either edge of the month, and nothing that ends before it', async () => {
    expect(await calendar(USER_IDS.daniel, '2027-02')).toEqual([
      ids.mayaFebruary,
      ids.hannahIntoMarch,
    ]);
    expect(await calendar(USER_IDS.daniel, '2027-04')).toEqual([ids.hannahOutOfMarch]);
  });

  it('for someone with no reports, the team query is only their own leave — never anyone else’s', async () => {
    expect(await calendar(USER_IDS.maya, '2027-03')).toEqual([ids.mayaApproved]);
    expect(await calendar(USER_IDS.priya, '2027-03')).toEqual([ids.priyaOwn]);
  });

  it('carries what the calendar shows: the person, status, type and half days', async () => {
    const [first] = await getTeamCalendar(USER_IDS.daniel, monthRange('2027-03'), sql);
    expect(first).toMatchObject({
      requester: { id: USER_IDS.hannah },
      status: 'approved',
      leaveType: { name: 'Vacation' },
      startHalfDay: false,
      endHalfDay: false,
    });
  });
});

describe('getMyCalendar (TASK-039)', () => {
  const mine = async (userId: string, month: string) =>
    (await getMyCalendar(userId, monthRange(month), sql)).map((request) => request.id);

  it('shows only your own approved and pending leave — not your team’s, not your manager’s', async () => {
    expect(await mine(USER_IDS.maya, '2027-03')).toEqual([ids.mayaApproved]);
    expect(await mine(USER_IDS.daniel, '2027-03')).toEqual([ids.danielOwn]); // not his reports
    expect(await mine(USER_IDS.liam, '2027-03')).toEqual([ids.liamPending]);
    expect(await mine(USER_IDS.priya, '2027-03')).toEqual([ids.priyaOwn]); // not the people she reviews
  });

  it('leaves out rejected and soft-deleted leave, and keeps the month edges', async () => {
    expect(await mine(USER_IDS.aisha, '2027-03')).toEqual([]); // her one is rejected
    expect(await mine(USER_IDS.tomas, '2027-03')).toEqual([]); // his one is soft-deleted
    expect(await mine(USER_IDS.hannah, '2027-03')).toEqual([
      ids.hannahIntoMarch,
      ids.hannahOutOfMarch,
    ]);
    expect(await mine(USER_IDS.maya, '2027-02')).toEqual([ids.mayaFebruary]);
  });
});

describe('getReviewCalendar (TASK-040)', () => {
  const review = async (hrId: string, month: string) =>
    (await getReviewCalendar(hrId, monthRange(month), sql)).map((request) => request.id);

  it('shows the people HR reviews — current staff with no manager — and HR’s own, by start date', async () => {
    expect(await review(USER_IDS.priya, '2027-03')).toEqual([
      ids.danielOwn,
      ids.sofiaOwn,
      ids.priyaOwn,
    ]);
  });

  it('never shows anyone who has a manager, a leaver, or rejected leave', async () => {
    const all = await review(USER_IDS.priya, '2027-03');
    for (const key of ['mayaApproved', 'liamPending', 'hannahIntoMarch', 'noahSofia']) {
      expect(all).not.toContain(ids[key]); // employees: their manager's calendar, not HR's
    }
    expect(all).not.toContain(ids.formerManager);
    expect(all).not.toContain(ids.danielOwnRejected);
  });
});
