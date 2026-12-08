import type postgres from 'postgres';
import { AppError } from '@/lib/api/errors';
import { getDb } from '@/lib/db/client';
import { logger } from '@/lib/logger';
import {
  type Approver,
  type BalanceWarning,
  type CancelOutcome,
  type ISODate,
  type LeaveRequestView,
  type LeaveStatus,
  type NextLeave,
  type SubmitLeaveRequestResult,
  type SubmittedLeaveRequest,
} from '@/lib/types/domain';
import { assertCtoCovers } from '@/lib/data/cto';
import { selectRequestViews, toRequestView, type RequestViewRow } from '@/lib/data/request-views';
import { countLeaveDays, formatDateRange, todayISO } from '@/lib/utils/dates';
import { formatDays } from '@/lib/utils/format';
import { type LeaveRequestInput } from '@/lib/validation/leave-request';
import { MY_REQUESTS_PAGE_SIZE, toPage, type Cursor } from '@/lib/validation/pagination';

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
  credited: boolean;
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
      select id, name, tracks_balance as "tracksBalance", credited
      from leave_types
      where id = ${input.leaveTypeId}`;
    if (!leaveType) throw new AppError('VALIDATION_ERROR', 'Choose a valid leave type');
    // CTO must be earned before it's taken (TASK-048): refused, not warned. Pending CTO counts as
    // spoken for, so two requests can't both count on the same credit.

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

    if (leaveType.credited) {
      await assertCtoCovers(
        tx,
        userId,
        {
          id: 'new',
          startDate: input.startDate,
          endDate: input.endDate,
          days: countLeaveDays(input.startDate, input.endDate, input),
        },
        ['approved', 'pending'],
        (covered) =>
          new AppError(
            'VALIDATION_ERROR',
            `You have ${formatDays(covered)} of CTO you can use on these dates — CTO must be earned before it’s taken`,
          ),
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

export interface MyRequestsQuery {
  status?: LeaveStatus;
  /** Page size (default 20; the dashboard's "Recent requests" asks for 4). */
  limit?: number;
  /** Where the previous page ended — older requests come next. */
  cursor?: Cursor;
}

export interface MyRequestsPage {
  requests: LeaveRequestView[];
  /** The next (older) page, or null on the last one. */
  nextCursor: string | null;
}

/**
 * One page of the user's own requests, newest first (TASK-012, GET ?scope=mine; paged since
 * TASK-024). Ownership is in the WHERE clause — a cursor only says where to start; soft-deleted
 * requests are excluded but never purged (BR-04). The index on (user_id, created_at desc, id desc)
 * makes every page an index read, however far back.
 */
export async function getMyRequests(
  userId: string,
  { status, limit = MY_REQUESTS_PAGE_SIZE, cursor }: MyRequestsQuery = {},
  sql: postgres.Sql = getDb(),
): Promise<MyRequestsPage> {
  const rows = await sql<RequestViewRow[]>`
    ${selectRequestViews(sql)}
    where r.user_id = ${userId}
      and not r.is_deleted
      ${status ? sql`and r.status = ${status}` : sql``}
      ${cursor ? sql`and (r.created_at, r.id) < (${cursor.at}::text::timestamptz, ${cursor.id}::uuid)` : sql``}
    order by r.created_at desc, r.id desc
    limit ${limit + 1}`;
  const page = toPage(rows, limit, toRequestView, (row) => ({
    at: row.createdAtExact,
    id: row.id,
  }));
  return { requests: page.items, nextCursor: page.nextCursor };
}

/** How many of the user's requests have each status — the tab counts, counted in SQL. */
export async function getMyRequestCounts(
  userId: string,
  sql: postgres.Sql = getDb(),
): Promise<Record<LeaveStatus | 'all', number>> {
  const rows = await sql<{ status: LeaveStatus; count: number }[]>`
    select status, count(*)::int as count
    from leave_requests
    where user_id = ${userId} and not is_deleted
    group by status`;
  const counts = { all: 0, pending: 0, approved: 0, rejected: 0, cancelled: 0 };
  for (const row of rows) {
    counts[row.status] = row.count;
    counts.all += row.count;
  }
  return counts;
}

/**
 * Cancels the user's own pending request (TASK-036), in one transaction:
 *
 * 1. Locks the request through the requester's own scope (`r.user_id = <user>`, AGENTS.md rule 1's
 *    shape). No row → 403, the same answer for an unknown id, someone else's request or a
 *    soft-deleted one, so the response never reveals that a request exists.
 * 2. Already cancelled → the same outcome again, with no second audit row: a retry after a lost
 *    response (#59) succeeds instead of erroring. Approved or rejected → 409. The row lock
 *    serialises a cancel racing a decision: whichever commits first wins, the other sees it.
 * 3. Sets `cancelled` and `cancelled_by`; the database sets `cancelled_at` and re-checks that the
 *    canceller is the requester (guard_decision). Never a delete or a soft delete (BR-04).
 * 4. Writes the `cancelled` audit row (rule 3). Balances are untouched: only approvals change
 *    them, and pending days and the overlap check already ignore a cancelled request.
 */
export async function cancelLeaveRequest(
  userId: string,
  requestId: string,
  sql: postgres.Sql = getDb(),
): Promise<CancelOutcome> {
  const { outcome, changed } = await sql.begin(async (tx) => {
    const [request] = await tx<{ id: string; status: LeaveStatus; cancelledAt: Date | null }[]>`
      select r.id, r.status, r.cancelled_at as "cancelledAt"
      from leave_requests r
      where r.id = ${requestId}
        and r.user_id = ${userId}
        and not r.is_deleted
      for no key update of r`;
    if (!request) {
      throw new AppError('FORBIDDEN', 'You can’t cancel this request');
    }
    if (request.status === 'cancelled' && request.cancelledAt) {
      const again: CancelOutcome = {
        requestId: request.id,
        status: 'cancelled',
        cancelledAt: request.cancelledAt.toISOString(),
      };
      return { outcome: again, changed: false };
    }
    if (request.status !== 'pending') {
      throw new AppError('CONFLICT', `This request was already ${request.status}`);
    }

    const [updated] = await tx<[{ cancelledAt: Date }]>`
      update leave_requests
      set status = 'cancelled', cancelled_by = ${userId}
      where id = ${request.id}
      returning cancelled_at as "cancelledAt"`;

    // BR-04 / AGENTS.md rule 3: the audit row commits with the cancellation or not at all.
    await tx`
      insert into audit_log (leave_request_id, actor_id, action)
      values (${request.id}, ${userId}, 'cancelled')`;

    const done: CancelOutcome = {
      requestId: request.id,
      status: 'cancelled',
      cancelledAt: updated.cancelledAt.toISOString(),
    };
    return { outcome: done, changed: true };
  });

  if (changed) logger.info({ requestId, userId }, 'leave_request.cancelled');
  return outcome;
}

/**
 * Your next approved leave (TASK-044): the earliest that hasn't ended by Manila's `today`, with
 * the days until it starts and ends. Only your own, approved and not deleted — pending may still be
 * rejected. Manila's today is passed in, so tests pin it.
 */
export async function getMyNextLeave(
  userId: string,
  sql: postgres.Sql = getDb(),
  { today = todayISO() }: { today?: ISODate } = {},
): Promise<NextLeave | null> {
  const [row] = await sql<(RequestViewRow & { startsInDays: number; endsInDays: number })[]>`
    select v.*,
      (v."startDate"::date - ${today}::date) as "startsInDays",
      (v."endDate"::date - ${today}::date) as "endsInDays"
    from (${selectRequestViews(sql)}
      where r.user_id = ${userId}
        and r.status = 'approved'
        and not r.is_deleted
        and r.end_date >= ${today}::date) v
    order by v."startDate", v.id
    limit 1`;
  if (!row) return null;
  const { startsInDays, endsInDays, ...view } = row;
  return { request: toRequestView(view), startsInDays, endsInDays };
}
