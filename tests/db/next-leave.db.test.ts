import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getMyNextLeave } from '@/lib/data/leave-requests';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type LeaveStatus } from '@/lib/types/domain';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-044 AC3 — your next approved leave, counted from a pinned Manila "today", against real
 * Postgres. Everything is in 2028, where the seed has nothing; Liam's leave only.
 */

let db: TestDatabase;
let sql: postgres.Sql;
const ids: Record<string, string> = {};

async function leave(
  key: string,
  userId: string,
  startDate: string,
  endDate: string,
  status: LeaveStatus,
  { deleted = false } = {},
) {
  const decided = status === 'approved' || status === 'rejected';
  const [row] = await sql<{ id: string }[]>`
    insert into leave_requests
      (user_id, leave_type_id, start_date, end_date, reason, status, decided_by, decided_at,
       decision_reason, cancelled_by, cancelled_at, is_deleted)
    values
      (${userId}, ${LEAVE_TYPE_IDS.unpaid}, ${startDate}, ${endDate}, 'Next leave test', ${status},
       ${decided ? USER_IDS.daniel : null}, ${decided ? sql`now()` : null},
       ${status === 'rejected' ? 'Clash' : null},
       ${status === 'cancelled' ? userId : null}, ${status === 'cancelled' ? sql`now()` : null},
       ${deleted})
    returning id`;
  ids[key] = row!.id;
}

const next = (today: string, userId: string = USER_IDS.liam) =>
  getMyNextLeave(userId, sql, { today });

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
  await db.applySeed();
  await leave('past', USER_IDS.liam, '2028-02-01', '2028-02-03', 'approved');
  await leave('march', USER_IDS.liam, '2028-03-10', '2028-03-12', 'approved');
  await leave('april', USER_IDS.liam, '2028-04-01', '2028-04-01', 'approved');
  // Earlier than March, but never counted:
  await leave('pending', USER_IDS.liam, '2028-03-01', '2028-03-01', 'pending');
  await leave('rejected', USER_IDS.liam, '2028-03-02', '2028-03-02', 'rejected');
  await leave('cancelled', USER_IDS.liam, '2028-03-03', '2028-03-03', 'cancelled');
  await leave('deleted', USER_IDS.liam, '2028-03-04', '2028-03-04', 'approved', { deleted: true });
  await leave('someoneElse', USER_IDS.aisha, '2028-03-05', '2028-03-05', 'approved');
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

describe('getMyNextLeave (AC3)', () => {
  it('the earliest of your own approved leave not yet over, with days to go', async () => {
    const found = await next('2028-02-25');
    expect(found?.request.id).toBe(ids.march);
    expect(found).toMatchObject({ startsInDays: 14, endsInDays: 16 });
  });

  it('never pending, rejected, cancelled, deleted or someone else’s', async () => {
    expect((await next('2028-02-28'))?.request.id).toBe(ids.march);
  });

  it('tomorrow is 1; on its days it is "on leave" (start ≤ 0 ≤ end); after it, the next one', async () => {
    expect((await next('2028-03-09'))?.startsInDays).toBe(1);
    expect(await next('2028-03-11')).toMatchObject({ startsInDays: -1, endsInDays: 1 });
    expect(await next('2028-03-12')).toMatchObject({ startsInDays: -2, endsInDays: 0 });
    expect((await next('2028-03-13'))?.request.id).toBe(ids.april);
  });

  it('null when nothing approved is coming', async () => {
    expect(await next('2028-04-02')).toBeNull();
    expect(await next('2028-02-25', USER_IDS.noah)).toBeNull();
  });
});
