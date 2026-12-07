import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getRequestDetails } from '@/lib/data/request-details';
import { LEAVE_TYPE_IDS, REQUEST_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type LeaveStatus } from '@/lib/types/domain';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-041 AC2 — who may open a request's page, against real Postgres (seeded from the fixtures).
 * Daniel manages Maya, Liam, Aisha, Tomás, Hannah; Sofia manages Noah and Grace; Priya is HR. The
 * requester, their manager, the decider and HR see it; anyone else gets `null`, the same as an
 * unknown or deleted request.
 */

let db: TestDatabase;
let sql: postgres.Sql;
const ids: Record<string, string> = {};
const MAYA_PENDING = REQUEST_IDS.mayaPendingVacation; // Vacation 21–24 Dec
const MAYA_REJECTED = REQUEST_IDS.mayaRejectedUnpaid; // rejected by Daniel, with a reason
const LEAVER = '00000000-0000-4000-8000-000000000099';
const MOVER = '00000000-0000-4000-8000-000000000098';
const SECOND_HR = '00000000-0000-4000-8000-000000000097';
const FORMER_HR = '00000000-0000-4000-8000-000000000096';
const HR_REPORT = '00000000-0000-4000-8000-000000000095';
const EMPLOYEE_REPORT = '00000000-0000-4000-8000-000000000094';
const UNKNOWN = '00000000-0000-4000-8000-0000000004ff';

async function leave(
  key: string,
  userId: string,
  status: LeaveStatus,
  { deleted = false, decider = USER_IDS.daniel } = {},
) {
  const [row] = await sql<{ id: string }[]>`
    insert into leave_requests
      (user_id, leave_type_id, start_date, end_date, reason, status, decided_by, decided_at,
       is_deleted)
    values
      (${userId}, ${LEAVE_TYPE_IDS.vacation}, '2027-03-10', '2027-03-11', 'Details test', ${status},
       ${status === 'pending' ? null : decider}, ${status === 'pending' ? null : sql`now()`},
       ${deleted})
    returning id`;
  ids[key] = row!.id;
}

const seen = async (viewer: string, request: string) =>
  (await getRequestDetails(viewer, request, sql))?.request.id ?? null;

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
  await db.applySeed();
  await sql`
    insert into users (id, name, email, role, manager_id, deactivated_at) values
      (${LEAVER}, 'Lena Left', 'lena.left@example.com', 'employee', ${USER_IDS.daniel}, now()),
      (${MOVER}, 'Mo Ver', 'mo.ver@example.com', 'employee', ${USER_IDS.daniel}, null),
      (${SECOND_HR}, 'Hana Second', 'hana.second@example.com', 'hr_admin', null, null),
      (${FORMER_HR}, 'Fern Former', 'fern.former@example.com', 'hr_admin', null, now()),
      -- Reporting to someone whose role has no manager's queue (code review).
      (${HR_REPORT}, 'Hal Report', 'hal.report@example.com', 'employee', ${USER_IDS.priya}, null),
      (${EMPLOYEE_REPORT}, 'Eve Report', 'eve.report@example.com', 'employee', ${USER_IDS.liam}, null)`;
  await leave('mayaDeleted', USER_IDS.maya, 'pending', { deleted: true });
  await leave('leaverPending', LEAVER, 'pending');
  await leave('moverApproved', MOVER, 'approved');
  // Decided by Daniel while Mo was on his team; Mo now reports to Sofia.
  await sql`update users set manager_id = ${USER_IDS.sofia} where id = ${MOVER}`;
  await leave('danielPending', USER_IDS.daniel, 'pending');
  await leave('priyaPending', USER_IDS.priya, 'pending');
  await leave('halPending', HR_REPORT, 'pending');
  await leave('evePending', EMPLOYEE_REPORT, 'pending');
});

afterAll(async () => {
  await db?.drop();
});

describe('getRequestDetails — who may see a request (AC2)', () => {
  it('the requester, their manager and any HR admin see a pending request', async () => {
    expect(await seen(USER_IDS.maya, MAYA_PENDING)).toBe(MAYA_PENDING);
    expect(await seen(USER_IDS.daniel, MAYA_PENDING)).toBe(MAYA_PENDING);
    expect(await seen(USER_IDS.priya, MAYA_PENDING)).toBe(MAYA_PENDING);
    expect(await seen(SECOND_HR, MAYA_PENDING)).toBe(MAYA_PENDING);
  });

  it('another team’s manager, a teammate and a former HR admin get null', async () => {
    expect(await seen(USER_IDS.sofia, MAYA_PENDING)).toBeNull();
    expect(await seen(USER_IDS.liam, MAYA_PENDING)).toBeNull();
    expect(await seen(USER_IDS.noah, MAYA_PENDING)).toBeNull();
    expect(await seen(FORMER_HR, MAYA_PENDING)).toBeNull();
  });

  it('whoever decided it still sees it after the requester moves teams; so does the new manager', async () => {
    expect(await seen(USER_IDS.daniel, ids.moverApproved!)).toBe(ids.moverApproved);
    expect(await seen(USER_IDS.sofia, ids.moverApproved!)).toBe(ids.moverApproved);
    expect(await seen(USER_IDS.liam, ids.moverApproved!)).toBeNull();
  });

  it('a manager sees a leaver’s request — a history read (rule 7)', async () => {
    expect(await seen(USER_IDS.daniel, ids.leaverPending!)).toBe(ids.leaverPending);
  });

  it('a deleted or unknown request is null for everyone, the requester and HR included', async () => {
    for (const viewer of [USER_IDS.maya, USER_IDS.daniel, USER_IDS.priya]) {
      expect(await seen(viewer, ids.mayaDeleted!)).toBeNull();
      expect(await seen(viewer, UNKNOWN)).toBeNull();
    }
  });

  it('a manager doesn’t see a peer manager’s request — HR reviews those', async () => {
    expect(await seen(USER_IDS.sofia, ids.danielPending!)).toBeNull();
    expect(await seen(USER_IDS.priya, ids.danielPending!)).toBe(ids.danielPending);
  });
});

describe('getRequestDetails — what the viewer may do (AC3)', () => {
  const flags = async (viewer: string, request: string) => {
    const details = await getRequestDetails(viewer, request, sql);
    return details && { canCancel: details.canCancel, canReview: details.canReview };
  };

  it('your own pending request: cancel, never review', async () => {
    expect(await flags(USER_IDS.maya, MAYA_PENDING)).toEqual({ canCancel: true, canReview: false });
    expect(await flags(USER_IDS.priya, ids.priyaPending!)).toEqual({
      canCancel: true,
      canReview: false,
    });
  });

  it('a manager reviews their report’s pending request', async () => {
    expect(await flags(USER_IDS.daniel, MAYA_PENDING)).toEqual({
      canCancel: false,
      canReview: true,
    });
    expect(await flags(USER_IDS.daniel, ids.leaverPending!)).toEqual({
      canCancel: false,
      canReview: true,
    });
  });

  it('HR reviews people with no manager — not a managed person’s request, not their own', async () => {
    expect(await flags(USER_IDS.priya, ids.danielPending!)).toEqual({
      canCancel: false,
      canReview: true,
    });
    expect(await flags(SECOND_HR, ids.priyaPending!)).toEqual({
      canCancel: false,
      canReview: true,
    });
    expect(await flags(USER_IDS.priya, MAYA_PENDING)).toEqual({
      canCancel: false,
      canReview: false,
    });
  });

  it('review follows the queues’ roles: no Review where Approvals wouldn’t list it', async () => {
    // HR's queue is people with no manager; an employee has no queue — even as a manager_id.
    expect(await flags(USER_IDS.priya, ids.halPending!)).toEqual({
      canCancel: false,
      canReview: false,
    });
    expect(await flags(USER_IDS.liam, ids.evePending!)).toEqual({
      canCancel: false,
      canReview: false,
    });
  });

  it('isManager: the current manager, not someone who once decided it', async () => {
    expect((await getRequestDetails(USER_IDS.sofia, ids.moverApproved!, sql))?.isManager).toBe(
      true,
    );
    expect((await getRequestDetails(USER_IDS.daniel, ids.moverApproved!, sql))?.isManager).toBe(
      false,
    );
    expect((await getRequestDetails(USER_IDS.priya, ids.priyaPending!, sql))?.isManager).toBe(
      false,
    );
  });

  it('a decided request offers nothing, even to its requester and manager', async () => {
    expect(await flags(USER_IDS.maya, MAYA_REJECTED)).toEqual({
      canCancel: false,
      canReview: false,
    });
    expect(await flags(USER_IDS.daniel, MAYA_REJECTED)).toEqual({
      canCancel: false,
      canReview: false,
    });
  });
});

describe('getRequestDetails — the request and its history (AC1)', () => {
  it('returns the request with its decision, and its audit rows oldest first', async () => {
    const details = await getRequestDetails(USER_IDS.maya, MAYA_REJECTED, sql);
    expect(details?.request).toMatchObject({
      status: 'rejected',
      leaveType: { name: 'Unpaid' },
      decider: { id: USER_IDS.daniel, name: 'Daniel Okafor' },
      decisionReason: 'Overlaps quarter-end close — can we move it a week?',
      requester: { id: USER_IDS.maya, name: 'Maya Santos', left: false },
    });
    expect(details?.history.map((entry) => [entry.action, entry.actor.name])).toEqual([
      ['submitted', 'Maya Santos'],
      ['rejected', 'Daniel Okafor'],
    ]);
    expect(details?.history[1]?.actor.role).toBe('manager');
    for (const entry of details?.history ?? []) {
      expect(entry.occurredAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    }
  });

  it('a request with no audit rows has an empty history, not null', async () => {
    expect((await getRequestDetails(USER_IDS.priya, ids.priyaPending!, sql))?.history).toEqual([]);
  });
});
