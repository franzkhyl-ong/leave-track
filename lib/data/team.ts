import type postgres from 'postgres';
import { AppError } from '@/lib/api/errors';
import { selectRequestViews, toRequestView, type RequestViewRow } from '@/lib/data/request-views';
import { getDb } from '@/lib/db/client';
import { type ISODate, type LeaveRequestView, type Role } from '@/lib/types/domain';

/**
 * Approval-queue reads (TASK-013, US-04). Server-only.
 *
 * BR-02 / AGENTS.md rule 1: the scope is part of every query, never a JS filter.
 * - A manager reviews their direct reports: `users.manager_id = <manager>`.
 * - An HR admin reviews people with no manager (including managers), never their own.
 * The queue reads the live `users.manager_id`, so an org-chart change moves pending
 * requests to the new manager automatically (US-04 AC2).
 */

/** Who is asking — always built from the session, never from request input. */
export interface ApproverIdentity {
  id: string;
  role: Role;
}

export type QueueView = 'pending' | 'decided';

function assertApprover(approver: ApproverIdentity) {
  if (approver.role === 'employee') {
    throw new AppError('FORBIDDEN', 'Only managers and HR have an approval queue');
  }
}

/** The WHERE condition selecting the requests this approver reviews. */
function pendingScope(sql: postgres.Sql, approver: ApproverIdentity) {
  return approver.role === 'hr_admin'
    ? sql`u.manager_id is null and r.user_id <> ${approver.id}`
    : sql`u.manager_id = ${approver.id}`;
}

/**
 * - `pending`: requests awaiting this approver (scope above), newest first.
 * - `decided`: requests this approver decided (`decided_by`). History follows the person who
 *   decided, so an org change neither hides your decisions nor hands them to someone else.
 */
export async function getTeamRequests(
  approver: ApproverIdentity,
  view: QueueView,
  sql: postgres.Sql = getDb(),
): Promise<LeaveRequestView[]> {
  assertApprover(approver);
  const scope =
    view === 'pending'
      ? sql`${pendingScope(sql, approver)} and r.status = 'pending'`
      : sql`r.decided_by = ${approver.id} and r.status <> 'pending'`;

  const rows = await sql<RequestViewRow[]>`
    ${selectRequestViews(sql)}
    where ${scope}
      and not r.is_deleted
    order by ${view === 'pending' ? sql`r.created_at` : sql`r.decided_at`} desc, r.id`;
  return rows.map(toRequestView);
}

/** The nav badge: same scope as the pending queue, counted. */
export async function countPendingApprovals(
  approver: ApproverIdentity,
  sql: postgres.Sql = getDb(),
): Promise<number> {
  assertApprover(approver);
  const [row] = await sql<[{ count: number }]>`
    select count(*)::int as count
    from leave_requests r
    join users u on u.id = r.user_id
    where ${pendingScope(sql, approver)}
      and r.status = 'pending'
      and not r.is_deleted`;
  return row.count;
}

export interface TeamSummary {
  pendingCount: number;
  reportCount: number;
  /** Direct reports' approved leave overlapping the given week. */
  onLeave: LeaveRequestView[];
}

/** The manager dashboard tiles. Every part is scoped to `managerId`'s direct reports. */
export async function getTeamSummary(
  managerId: string,
  week: { from: ISODate; to: ISODate },
  sql: postgres.Sql = getDb(),
): Promise<TeamSummary> {
  const manager: ApproverIdentity = { id: managerId, role: 'manager' };
  const [pendingCount, [reports], onLeave] = await Promise.all([
    countPendingApprovals(manager, sql),
    sql<[{ count: number }]>`
      select count(*)::int as count from users where manager_id = ${managerId}`,
    sql<RequestViewRow[]>`
      ${selectRequestViews(sql)}
      where u.manager_id = ${managerId}
        and r.status = 'approved'
        and not r.is_deleted
        and r.start_date <= ${week.to}
        and r.end_date >= ${week.from}
      order by r.start_date, r.id`,
  ]);
  return { pendingCount, reportCount: reports.count, onLeave: onLeave.map(toRequestView) };
}
