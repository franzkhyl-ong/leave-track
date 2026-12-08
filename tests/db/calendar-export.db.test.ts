import type postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getCalendarExport } from '@/lib/data/team';
import { calendarIcs } from '@/lib/export/ics';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type LeaveStatus } from '@/lib/types/domain';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-050 AC2 — the Calendar export's scope against real Postgres (seeded from the fixtures).
 * Daniel manages Maya, Liam, Aisha, Tomás, Hannah; Sofia manages Noah and Grace; Priya is HR.
 * "Today" is pinned to 1 March 2031 and everything here is around it, where the seed has nothing.
 */

let db: TestDatabase;
let sql: postgres.Sql;
const ids: Record<string, string> = {};
const TODAY = '2031-03-01';
const LEAVER = '00000000-0000-4000-8000-000000000097';

async function leave(
  key: string,
  userId: string,
  startDate: string,
  endDate: string,
  status: LeaveStatus,
  { deleted = false, decider = USER_IDS.daniel } = {},
) {
  const decided = status === 'approved' || status === 'rejected';
  const [row] = await sql<{ id: string }[]>`
    insert into leave_requests
      (user_id, leave_type_id, start_date, end_date, reason, status, decided_by, decided_at,
       decision_reason, cancelled_by, cancelled_at, is_deleted)
    values
      (${userId}, ${LEAVE_TYPE_IDS.vacation}, ${startDate}, ${endDate}, 'Private reason', ${status},
       ${decided ? decider : null}, ${decided ? sql`now()` : null},
       ${status === 'rejected' ? 'Clash' : null},
       ${status === 'cancelled' ? userId : null}, ${status === 'cancelled' ? sql`now()` : null},
       ${deleted})
    returning id`;
  ids[key] = row!.id;
}

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
  await db.applySeed();
  await sql`
    insert into users (id, name, email, role, manager_id, deactivated_at)
    values (${LEAVER}, 'Lena Left', 'lena.left@example.com', 'employee', ${USER_IDS.daniel}, now())`;

  // Maya (Daniel's report): what an employee's own export is made of.
  await leave('mayaUpcoming', USER_IDS.maya, '2031-03-10', '2031-03-12', 'approved');
  await leave('mayaToday', USER_IDS.maya, '2031-02-27', '2031-03-01', 'approved');
  await leave('mayaPast', USER_IDS.maya, '2031-02-10', '2031-02-28', 'approved');
  await leave('mayaPending', USER_IDS.maya, '2031-03-20', '2031-03-20', 'pending');
  await leave('mayaRejected', USER_IDS.maya, '2031-03-21', '2031-03-21', 'rejected');
  await leave('mayaCancelled', USER_IDS.maya, '2031-03-22', '2031-03-22', 'cancelled');
  await leave('mayaDeleted', USER_IDS.maya, '2031-03-23', '2031-03-23', 'approved', {
    deleted: true,
  });
  // Daniel's team, and Daniel himself (no manager: HR decides his leave).
  await leave('liam', USER_IDS.liam, '2031-03-05', '2031-03-05', 'approved');
  await leave('leaver', LEAVER, '2031-03-06', '2031-03-06', 'approved');
  await leave('danielOwn', USER_IDS.daniel, '2031-03-07', '2031-03-07', 'approved', {
    decider: USER_IDS.priya,
  });
  // Sofia's team, and Sofia (no manager), and Priya's own.
  await leave('noah', USER_IDS.noah, '2031-03-08', '2031-03-08', 'approved', {
    decider: USER_IDS.sofia,
  });
  await leave('sofiaOwn', USER_IDS.sofia, '2031-03-09', '2031-03-09', 'approved', {
    decider: USER_IDS.priya,
  });
  await leave('priyaOwn', USER_IDS.priya, '2031-03-11', '2031-03-11', 'approved', {
    decider: USER_IDS.daniel,
  });
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

const exported = async (
  id: string,
  role: 'employee' | 'manager' | 'hr_admin',
  view: 'mine' | 'team',
  limit?: number,
) =>
  (await getCalendarExport({ id, role }, view, sql, { today: TODAY, limit })).map(
    (request) => request.id,
  );

describe('getCalendarExport (TASK-050)', () => {
  it('mine: your own approved leave from today on, by start date — including leave under way today', async () => {
    expect(await exported(USER_IDS.maya, 'employee', 'mine')).toEqual([
      ids.mayaToday,
      ids.mayaUpcoming,
    ]);
  });

  it('never pending, rejected, cancelled, deleted or past leave', async () => {
    const mine = await exported(USER_IDS.maya, 'employee', 'mine');
    for (const key of ['mayaPast', 'mayaPending', 'mayaRejected', 'mayaCancelled', 'mayaDeleted']) {
      expect(mine).not.toContain(ids[key]);
    }
  });

  it('an employee asking for a team is only ever their own leave', async () => {
    expect(await exported(USER_IDS.maya, 'employee', 'team')).toEqual(
      await exported(USER_IDS.maya, 'employee', 'mine'),
    );
  });

  it('a manager’s mine is their own only — not their team’s', async () => {
    expect(await exported(USER_IDS.daniel, 'manager', 'mine')).toEqual([ids.danielOwn]);
  });

  it('a manager’s team: current direct reports and their own — never another team or a leaver (rule 1, rule 7)', async () => {
    expect(await exported(USER_IDS.daniel, 'manager', 'team')).toEqual([
      ids.mayaToday,
      ids.liam,
      ids.danielOwn,
      ids.mayaUpcoming,
    ]);
    const sofias = await exported(USER_IDS.sofia, 'manager', 'team');
    expect(sofias).toEqual([ids.noah, ids.sofiaOwn]);
    expect(sofias).not.toContain(ids.mayaUpcoming);
  });

  it('HR’s team: current staff with no manager, and HR’s own — never anyone with a manager (#68)', async () => {
    const hr = await exported(USER_IDS.priya, 'hr_admin', 'team');
    expect(hr).toEqual([ids.danielOwn, ids.sofiaOwn, ids.priyaOwn]);
    for (const key of ['mayaUpcoming', 'liam', 'noah', 'leaver']) {
      expect(hr).not.toContain(ids[key]);
    }
  });

  it('stops at the limit, keeping the earliest', async () => {
    expect(await exported(USER_IDS.daniel, 'manager', 'team', 2)).toEqual([
      ids.mayaToday,
      ids.liam,
    ]);
  });

  describe('without a pinned day', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('"today" is Manila’s: at 17:00 UTC on 28 Feb it is already 1 March (code review)', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2031-02-28T17:00:00Z'));
      const byDefault = (
        await getCalendarExport({ id: USER_IDS.maya, role: 'employee' }, 'mine', sql)
      ).map((request) => request.id);
      // Leave that ended on 28 Feb is gone, as with the pinned 1 March.
      expect(byDefault).toEqual([ids.mayaToday, ids.mayaUpcoming]);
    });
  });

  it('the file made from the real rows carries no reason or decision note (code review)', async () => {
    for (const [id, role] of [
      [USER_IDS.maya, 'employee'],
      [USER_IDS.daniel, 'manager'],
      [USER_IDS.priya, 'hr_admin'],
    ] as const) {
      const rows = await getCalendarExport({ id, role }, 'team', sql, { today: TODAY });
      expect(rows.length).toBeGreaterThan(0);
      const text = calendarIcs(rows, { viewerId: id });
      expect(text).not.toMatch(/Private reason|Clash|@example\.com/);
    }
  });
});
