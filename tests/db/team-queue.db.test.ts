import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { submitLeaveRequest } from '@/lib/data/leave-requests';
import {
  countPendingApprovals,
  getTeamRequests,
  getTeamSummary,
  type ApproverIdentity,
} from '@/lib/data/team';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type LeaveRequestInput } from '@/lib/validation/leave-request';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-013 — approval queues against real Postgres (seeded from the fixtures).
 * Org chart: Daniel manages Maya, Liam, Aisha, Tomás, Hannah (5). Sofia manages Noah, Grace.
 * Priya (HR), Daniel and Sofia have no manager.
 * Seeded pending: Maya, Liam (+ a soft-deleted one), Tomás, Hannah → Daniel; Noah → Sofia.
 * Seeded decisions: Daniel decided 3 of Maya's and 1 of Aisha's; Sofia decided 1 of Grace's.
 */

let db: TestDatabase;
let sql: postgres.Sql;

const daniel: ApproverIdentity = { id: USER_IDS.daniel, role: 'manager' };
const sofia: ApproverIdentity = { id: USER_IDS.sofia, role: 'manager' };
const priya: ApproverIdentity = { id: USER_IDS.priya, role: 'hr_admin' };

const DANIELS_TEAM = [
  USER_IDS.maya,
  USER_IDS.liam,
  USER_IDS.aisha,
  USER_IDS.tomas,
  USER_IDS.hannah,
] as const;

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
  await db.applySeed();
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

const submit = (userId: string, fields: Partial<LeaveRequestInput> = {}) =>
  submitLeaveRequest(
    userId,
    {
      leaveTypeId: LEAVE_TYPE_IDS.unpaid,
      startDate: '2027-05-03',
      endDate: '2027-05-03',
      startHalfDay: false,
      endHalfDay: false,
      reason: 'Queue test',
      ...fields,
    },
    sql,
  );

const requesters = async (approver: ApproverIdentity) =>
  new Set((await getTeamRequests(approver, 'pending', sql)).map((r) => r.userId));

describe('AC1 — a manager with 5 direct reports sees exactly those 5', () => {
  it('shows every direct report’s pending request and no one else’s', async () => {
    await submit(USER_IDS.aisha); // so all 5 reports have something pending
    const queue = await getTeamRequests(daniel, 'pending', sql);
    expect(new Set(queue.map((r) => r.userId))).toEqual(new Set(DANIELS_TEAM));
    expect(queue.every((r) => r.status === 'pending')).toBe(true);
  });

  it('never shows another team’s requests (Sofia’s report Noah)', async () => {
    expect((await requesters(daniel)).has(USER_IDS.noah)).toBe(false);
    expect(await requesters(sofia)).toEqual(new Set([USER_IDS.noah]));
  });

  it('excludes soft-deleted requests', async () => {
    const queue = await getTeamRequests(daniel, 'pending', sql);
    expect(queue.map((r) => r.reason)).not.toContain('Duplicate of an earlier request');
  });

  it('badge count always equals the pending queue length', async () => {
    for (const approver of [daniel, sofia, priya]) {
      const queue = await getTeamRequests(approver, 'pending', sql);
      expect(await countPendingApprovals(approver, sql)).toBe(queue.length);
    }
  });
});

describe('Decided view — the decisions this approver made', () => {
  it('lists only requests decided by this approver', async () => {
    const decided = await getTeamRequests(daniel, 'decided', sql);
    expect(decided).toHaveLength(4);
    expect(decided.every((r) => r.decidedBy === USER_IDS.daniel && r.status !== 'pending')).toBe(
      true,
    );
    const sofiasDecided = await getTeamRequests(sofia, 'decided', sql);
    expect(sofiasDecided.map((r) => r.userId)).toEqual([USER_IDS.grace]);
  });
});

describe('HR queue — people with no manager, never your own', () => {
  it('shows a manager’s pending request to HR, but not HR’s own', async () => {
    const managersRequest = await submit(USER_IDS.daniel, {
      startDate: '2027-06-01',
      endDate: '2027-06-01',
    });
    const ownRequest = await submit(USER_IDS.priya, {
      startDate: '2027-06-02',
      endDate: '2027-06-02',
    });
    const ids = (await getTeamRequests(priya, 'pending', sql)).map((r) => r.id);
    expect(ids).toContain(managersRequest.request.id);
    expect(ids).not.toContain(ownRequest.request.id);
  });

  it('never shows HR the requests of people who have a manager', async () => {
    const queue = await getTeamRequests(priya, 'pending', sql);
    const withManager = new Set<string>([...DANIELS_TEAM, USER_IDS.noah, USER_IDS.grace]);
    expect(queue.some((r) => withManager.has(r.userId))).toBe(false);
  });

  it('a manager never sees the requests HR reviews (managers’ own requests)', async () => {
    expect((await requesters(daniel)).has(USER_IDS.daniel)).toBe(false);
    expect((await requesters(sofia)).has(USER_IDS.daniel)).toBe(false);
  });
});

describe('only approvers have a queue', () => {
  it('refuses an employee in the data layer too', async () => {
    const employee: ApproverIdentity = { id: USER_IDS.maya, role: 'employee' };
    await expect(getTeamRequests(employee, 'pending', sql)).rejects.toBeInstanceOf(AppError);
    await expect(countPendingApprovals(employee, sql)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('getTeamSummary — the manager dashboard tiles', () => {
  it('counts direct reports and lists only their approved leave in the week', async () => {
    // Aisha (Daniel's) is on approved leave 24–25 Nov 2026; Grace (Sofia's) was out 2 Nov.
    const summary = await getTeamSummary(daniel.id, { from: '2026-11-23', to: '2026-11-29' }, sql);
    expect(summary.reportCount).toBe(5);
    expect(summary.pendingCount).toBe(await countPendingApprovals(daniel, sql));
    expect(summary.onLeave.map((r) => r.userId)).toEqual([USER_IDS.aisha]);
    const sofias = await getTeamSummary(sofia.id, { from: '2026-11-23', to: '2026-11-29' }, sql);
    expect(sofias.onLeave).toEqual([]);
  });

  it('only counts leave that overlaps the week', async () => {
    const later = await getTeamSummary(daniel.id, { from: '2026-11-30', to: '2026-12-06' }, sql);
    expect(later.onLeave).toEqual([]);
  });
});

// Runs last: it changes the org chart.
describe('AC2 — an org-chart change moves pending requests to the new manager', () => {
  it('moves Noah’s pending request from Sofia’s queue to Daniel’s', async () => {
    const before = await countPendingApprovals(daniel, sql);
    await sql`update users set manager_id = ${USER_IDS.daniel} where id = ${USER_IDS.noah}`;

    expect((await requesters(daniel)).has(USER_IDS.noah)).toBe(true);
    expect((await requesters(sofia)).has(USER_IDS.noah)).toBe(false);
    expect(await countPendingApprovals(daniel, sql)).toBe(before + 1);
  });

  it('keeps past decisions with whoever made them', async () => {
    await sql`update users set manager_id = ${USER_IDS.sofia} where id = ${USER_IDS.maya}`;
    // Maya's pending request moves to Sofia; Daniel's 3 decisions on Maya stay his.
    expect((await requesters(sofia)).has(USER_IDS.maya)).toBe(true);
    const danielDecided = await getTeamRequests(daniel, 'decided', sql);
    expect(danielDecided.filter((r) => r.userId === USER_IDS.maya)).toHaveLength(3);
    const sofiaDecided = await getTeamRequests(sofia, 'decided', sql);
    expect(sofiaDecided.some((r) => r.userId === USER_IDS.maya)).toBe(false);
  });
});
