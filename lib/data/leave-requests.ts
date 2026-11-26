import type postgres from 'postgres';
import { AppError } from '@/lib/api/errors';
import { getDb } from '@/lib/db/client';
import { logger } from '@/lib/logger';
import {
  type Approver,
  type BalanceWarning,
  type LeaveRequestView,
  type LeaveStatus,
  type SubmitLeaveRequestResult,
  type SubmittedLeaveRequest,
} from '@/lib/types/domain';
import { formatDateRange } from '@/lib/utils/dates';
import { type LeaveRequestInput } from '@/lib/validation/leave-request';

/**
 * Leave request reads and writes (TASK-011 submit, TASK-012 "mine"). Server-only: pages and
 * route handlers call these; components never do. The user's ID always comes from the session.
 */

interface RequesterRow {
  id: string;
  managerId: string | null;
  managerName: string | null;
}

interface LeaveTypeRow {
  id: string;
  name: string;
  tracksBalance: boolean;
}

interface InsertedRow extends Omit<SubmittedLeaveRequest, 'createdAt'> {
  createdAt: Date;
}

const roundDays = (value: number) => Math.round(value * 100) / 100;

/**
 * Creates a pending request and its `submitted` audit row in one transaction.
 *
 * - Locks the requester's user row first (FOR NO KEY UPDATE), so two concurrent
 *   submissions from the same person run one after the other and the overlap check
 *   sees the first. NO KEY leaves inserts that reference the user (FKs) unblocked.
 * - Rejects overlap with the requester's own pending/approved requests, to the
 *   half day (a morning and an afternoon on the same date don't clash).
 * - Never blocks on balance: an over-balance request is saved and a warning is
 *   returned (US-01 AC3). Untracked types (Unpaid) are never checked (US-08 AC2).
 * - "Notifying" the approver means the request is now in their queue (TASK-013);
 *   users without a manager are reviewed by HR.
 */
export async function submitLeaveRequest(
  userId: string,
  input: LeaveRequestInput,
  sql: postgres.Sql = getDb(),
): Promise<SubmitLeaveRequestResult> {
  const result = await sql.begin(async (tx) => {
    const [requester] = await tx<RequesterRow[]>`
      select u.id, u.manager_id as "managerId", m.name as "managerName"
      from users u
      left join users m on m.id = u.manager_id
      where u.id = ${userId}
      for no key update of u`;
    if (!requester) {
      // Signed in, but no account row: signing in again can't fix it, so not a 401.
      throw new AppError('FORBIDDEN', 'Your account isn’t set up in LeaveTrack yet. Contact HR.');
    }

    const [leaveType] = await tx<LeaveTypeRow[]>`
      select id, name, tracks_balance as "tracksBalance"
      from leave_types
      where id = ${input.leaveTypeId}`;
    if (!leaveType) throw new AppError('VALIDATION_ERROR', 'Choose a valid leave type');

    // Each date has two half-day slots (morning = 0, afternoon = 1). Two requests
    // overlap when their slot ranges intersect.
    const [overlap] = await tx<{ startDate: string; endDate: string }[]>`
      select start_date::text as "startDate", end_date::text as "endDate"
      from leave_requests
      where user_id = ${userId}
        and not is_deleted
        and status in ('pending', 'approved')
        and (start_date - date '2000-01-01') * 2 + start_half_day::int
          <= (${input.endDate}::date - date '2000-01-01') * 2 + 1 - ${input.endHalfDay}::boolean::int
        and (${input.startDate}::date - date '2000-01-01') * 2 + ${input.startHalfDay}::boolean::int
          <= (end_date - date '2000-01-01') * 2 + 1 - end_half_day::int
      order by start_date
      limit 1`;
    if (overlap) {
      throw new AppError(
        'CONFLICT',
        `These dates overlap your request for ${formatDateRange(overlap.startDate, overlap.endDate)}`,
      );
    }

    // Read the balance before inserting so "pending" excludes this request.
    let remaining: number | null = null;
    if (leaveType.tracksBalance) {
      const [balance] = await tx<{ confirmed: number; pending: number }[]>`
        select
          coalesce((
            select balance from leave_balances
            where user_id = ${userId} and leave_type_id = ${leaveType.id}
          ), 0)::float8 as confirmed,
          coalesce((
            select sum(days) from leave_requests
            where user_id = ${userId} and leave_type_id = ${leaveType.id}
              and status = 'pending' and not is_deleted
          ), 0)::float8 as pending`;
      remaining = roundDays((balance?.confirmed ?? 0) - (balance?.pending ?? 0));
    }

    const [inserted] = await tx<InsertedRow[]>`
      insert into leave_requests
        (user_id, leave_type_id, start_date, end_date, start_half_day, end_half_day, reason)
      values (
        ${userId}, ${leaveType.id}, ${input.startDate}, ${input.endDate},
        ${input.startHalfDay}, ${input.endHalfDay}, ${input.reason}
      )
      returning
        id,
        leave_type_id as "leaveTypeId",
        start_date::text as "startDate",
        end_date::text as "endDate",
        start_half_day as "startHalfDay",
        end_half_day as "endHalfDay",
        days::float8 as days,
        status,
        created_at as "createdAt"`;
    if (!inserted) throw new Error('Insert into leave_requests returned no row');

    // BR-04 / AGENTS.md rule 3: the audit row commits with the request or not at all.
    await tx`
      insert into audit_log (leave_request_id, actor_id, action)
      values (${inserted.id}, ${userId}, 'submitted')`;

    const approver: Approver =
      requester.managerId && requester.managerName
        ? { kind: 'manager', id: requester.managerId, name: requester.managerName }
        : { kind: 'hr' };

    const warning: BalanceWarning | null =
      remaining !== null && inserted.days > remaining
        ? { leaveTypeName: leaveType.name, requested: inserted.days, remaining }
        : null;

    return {
      request: { ...inserted, createdAt: inserted.createdAt.toISOString() },
      approver,
      warning,
    };
  });

  logger.info(
    {
      requestId: result.request.id,
      userId,
      approver: result.approver.kind,
      approverId: result.approver.kind === 'manager' ? result.approver.id : null,
      overBalance: result.warning !== null,
    },
    'leave_request.submitted',
  );
  return result;
}

interface MyRequestRow {
  id: string;
  userId: string;
  leaveTypeId: string;
  leaveTypeName: string;
  tracksBalance: boolean;
  startDate: string;
  endDate: string;
  startHalfDay: boolean;
  endHalfDay: boolean;
  days: number;
  reason: string;
  status: LeaveStatus;
  decidedBy: string | null;
  deciderName: string | null;
  decidedAt: Date | null;
  decisionReason: string | null;
  createdAt: Date;
  requesterName: string;
  requesterEmail: string;
}

export interface MyRequestsQuery {
  status?: LeaveStatus;
  /** Newest N only (e.g. the dashboard's "Recent requests"). */
  limit?: number;
}

/**
 * The user's own requests, newest first (TASK-012, GET ?scope=mine). Ownership is in the
 * WHERE clause; soft-deleted requests are excluded but never purged (BR-04).
 */
export async function getMyRequests(
  userId: string,
  { status, limit }: MyRequestsQuery = {},
  sql: postgres.Sql = getDb(),
): Promise<LeaveRequestView[]> {
  const rows = await sql<MyRequestRow[]>`
    select
      r.id,
      r.user_id as "userId",
      r.leave_type_id as "leaveTypeId",
      lt.name as "leaveTypeName",
      lt.tracks_balance as "tracksBalance",
      r.start_date::text as "startDate",
      r.end_date::text as "endDate",
      r.start_half_day as "startHalfDay",
      r.end_half_day as "endHalfDay",
      r.days::float8 as days,
      r.reason,
      r.status,
      r.decided_by as "decidedBy",
      d.name as "deciderName",
      r.decided_at as "decidedAt",
      r.decision_reason as "decisionReason",
      r.created_at as "createdAt",
      u.name as "requesterName",
      u.email as "requesterEmail"
    from leave_requests r
    join users u on u.id = r.user_id
    join leave_types lt on lt.id = r.leave_type_id
    left join users d on d.id = r.decided_by
    where r.user_id = ${userId}
      and not r.is_deleted
      ${status ? sql`and r.status = ${status}` : sql``}
    order by r.created_at desc, r.id
    ${limit ? sql`limit ${limit}` : sql``}`;

  return rows.map((row) => ({
    id: row.id,
    userId: row.userId,
    leaveTypeId: row.leaveTypeId,
    startDate: row.startDate,
    endDate: row.endDate,
    startHalfDay: row.startHalfDay,
    endHalfDay: row.endHalfDay,
    reason: row.reason,
    status: row.status,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    decisionReason: row.decisionReason,
    isDeleted: false,
    createdAt: row.createdAt.toISOString(),
    requester: { id: row.userId, name: row.requesterName, email: row.requesterEmail },
    leaveType: { id: row.leaveTypeId, name: row.leaveTypeName, tracksBalance: row.tracksBalance },
    days: row.days,
    decider: row.decidedBy && row.deciderName ? { id: row.decidedBy, name: row.deciderName } : null,
  }));
}
