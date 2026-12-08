import type postgres from 'postgres';
import { AppError } from '@/lib/api/errors';
import { assertCtoCovers } from '@/lib/data/cto';
import { selectRequestViews, toRequestView, type RequestViewRow } from '@/lib/data/request-views';
import { getDb } from '@/lib/db/client';
import { logger } from '@/lib/logger';
import {
  type DecisionOutcome,
  type ISODate,
  type LeaveRequestView,
  type LeaveStatus,
  type Role,
  type TeamOverlap,
  type TeamRequestView,
} from '@/lib/types/domain';
import { APP_TIME_ZONE, todayISO } from '@/lib/utils/dates';
import { formatDays } from '@/lib/utils/format';
import { SOON_START_DAYS, WAITING_FLAG_DAYS } from '@/lib/utils/urgency';
import { type DecisionInput } from '@/lib/validation/decision';

/**
 * Approval queues (TASK-013, US-04) and decisions (TASK-014, US-03). Server-only.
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

export function assertApprover(approver: ApproverIdentity) {
  if (approver.role === 'employee') {
    throw new AppError('FORBIDDEN', 'Only managers and HR have an approval queue');
  }
}

/** The WHERE condition selecting the requests this approver reviews (and may decide). */
export function pendingScope(
  sql: postgres.Sql | postgres.TransactionSql,
  approver: ApproverIdentity,
) {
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
  /** Manila's today (TASK-042's day counts); passed in so tests can pin the clock. */
  { today = todayISO() }: { today?: ISODate } = {},
): Promise<TeamRequestView[]> {
  assertApprover(approver);
  const scope =
    view === 'pending'
      ? sql`${pendingScope(sql, approver)} and r.status = 'pending'`
      : sql`r.decided_by = ${approver.id} and r.status in ('approved', 'rejected')`;

  // Coverage (TASK-042): on a manager's pending queue, who else on the team is off on
  // overlapping dates — the same scope as the queue (their direct reports, current staff
  // only — a leaver isn't cover) plus the manager themself. HR's queue is everyone with no
  // manager, not a team, so it gets none.
  const overlaps =
    view === 'pending' && approver.role === 'manager'
      ? sql`coalesce((
          select json_agg(json_build_object(
              'requestId', o.id,
              'userId', o.user_id,
              'name', ou.name,
              'isYou', o.user_id = ${approver.id},
              'status', o.status,
              'startDate', o.start_date::text,
              'endDate', o.end_date::text
            ) order by o.start_date, ou.name, o.id)
          from leave_requests o
          join users ou on ou.id = o.user_id
          where (ou.manager_id = ${approver.id} or o.user_id = ${approver.id})
            and ou.deactivated_at is null
            and o.user_id <> v."userId"
            and o.status in ('approved', 'pending')
            and not o.is_deleted
            and o.start_date <= v."endDate"::date
            and o.end_date >= v."startDate"::date
        ), '[]'::json)`
      : sql`'[]'::json`;

  // The requester's balance for the request's own leave type (US-08), so the approver
  // sees a shortfall before approving (over-balance approvals are allowed). Waiting and
  // starting are counted in Philippine days (TASK-038), never by the browser's clock.
  const rows = await sql<
    (RequestViewRow & {
      balance: number | null;
      overlaps: TeamOverlap[];
      waitingDays: number;
      startsInDays: number;
    })[]
  >`
    select
      v.*,
      case when v."tracksBalance" then coalesce(b.balance, 0) end::float8 as balance,
      ${overlaps} as overlaps,
      (${today}::date - (v."createdAt" at time zone ${APP_TIME_ZONE})::date) as "waitingDays",
      (v."startDate"::date - ${today}::date) as "startsInDays"
    from (${selectRequestViews(sql)}
      where ${scope}
        and not r.is_deleted) v
    left join leave_balances b on b.user_id = v."userId" and b.leave_type_id = v."leaveTypeId"
    order by ${view === 'pending' ? sql`v."createdAt"` : sql`v."decidedAt"`} desc, v.id`;
  return rows.map((row) => ({
    ...toRequestView(row),
    balance: row.balance,
    overlaps: row.overlaps,
    waitingDays: row.waitingDays,
    startsInDays: row.startsInDays,
  }));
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
  /** Of those, waiting 3+ Philippine days / starting soon — the cards' badges (TASK-043). */
  waitingCount: number;
  soonCount: number;
  reportCount: number;
  /** Direct reports' approved leave overlapping the given week. */
  onLeave: LeaveRequestView[];
}

/**
 * The open approvals and how many need attention (TASK-043): the pending queue's own scope, and
 * the thresholds the cards' badges use (lib/utils/urgency), in Philippine days.
 */
export async function countAttention(
  approver: ApproverIdentity,
  sql: postgres.Sql = getDb(),
  { today = todayISO() }: { today?: ISODate } = {},
): Promise<{ pendingCount: number; waitingCount: number; soonCount: number }> {
  assertApprover(approver);
  const [row] = await sql<[{ pendingCount: number; waitingCount: number; soonCount: number }]>`
    select
      count(*)::int as "pendingCount",
      count(*) filter (
        where ${today}::date - (r.created_at at time zone ${APP_TIME_ZONE})::date
          >= ${WAITING_FLAG_DAYS}
      )::int as "waitingCount",
      count(*) filter (where r.start_date - ${today}::date <= ${SOON_START_DAYS})::int
        as "soonCount"
    from leave_requests r
    join users u on u.id = r.user_id
    where ${pendingScope(sql, approver)}
      and r.status = 'pending'
      and not r.is_deleted`;
  return row;
}

/** The manager dashboard tiles. Every part is scoped to `managerId`'s direct reports. */
export async function getTeamSummary(
  managerId: string,
  week: { from: ISODate; to: ISODate },
  sql: postgres.Sql = getDb(),
  { today = todayISO() }: { today?: ISODate } = {},
): Promise<TeamSummary> {
  const manager: ApproverIdentity = { id: managerId, role: 'manager' };
  const [attention, [reports], onLeave] = await Promise.all([
    countAttention(manager, sql, { today }),
    sql<[{ count: number }]>`
      select count(*)::int as count from users
      where manager_id = ${managerId} and deactivated_at is null`,
    sql<RequestViewRow[]>`
      ${selectRequestViews(sql)}
      where u.manager_id = ${managerId}
        and r.status = 'approved'
        and not r.is_deleted
        and r.start_date <= ${week.to}
        and r.end_date >= ${week.from}
      order by r.start_date, r.id`,
  ]);
  return { ...attention, reportCount: reports.count, onLeave: onLeave.map(toRequestView) };
}

/** What any calendar shows: approved and pending leave, not deleted, overlapping `range`. */
function calendarLeave(sql: postgres.Sql, range: { from: ISODate; to: ISODate }) {
  return sql`
    r.status in ('approved', 'pending')
    and not r.is_deleted
    and r.start_date <= ${range.to}
    and r.end_date >= ${range.from}`;
}

/**
 * The team calendar (TASK-035, TASK-039): a manager's current direct reports' leave and their own
 * (marked "You" on screen — whether the team is covered includes the manager), overlapping
 * `range` (a month's grid). Scope, leavers and status are all in the query (rule 1; rule 7: a
 * calendar is about current staff, unlike the queue, which keeps a leaver's requests). Bounded by
 * one team and one month, so not paged — like "Out this week" above.
 */
export async function getTeamCalendar(
  managerId: string,
  range: { from: ISODate; to: ISODate },
  sql: postgres.Sql = getDb(),
): Promise<LeaveRequestView[]> {
  const rows = await sql<RequestViewRow[]>`
    ${selectRequestViews(sql)}
    where ((u.manager_id = ${managerId} and u.deactivated_at is null) or r.user_id = ${managerId})
      and ${calendarLeave(sql, range)}
    order by r.start_date, u.name, r.id`;
  return rows.map(toRequestView);
}

/**
 * HR's second calendar tab (TASK-040): the people HR reviews — current staff with no manager (the
 * managers and the HR admins), the same people as HR's approval queue (pendingScope above) — and
 * the HR admin themself. Never everyone: an org-wide calendar wouldn't scale and would expose
 * sick leave beyond what the job needs (backlog #68).
 */
export async function getReviewCalendar(
  hrId: string,
  range: { from: ISODate; to: ISODate },
  sql: postgres.Sql = getDb(),
): Promise<LeaveRequestView[]> {
  const rows = await sql<RequestViewRow[]>`
    ${selectRequestViews(sql)}
    where ((u.manager_id is null and u.deactivated_at is null) or r.user_id = ${hrId})
      and ${calendarLeave(sql, range)}
    order by r.start_date, u.name, r.id`;
  return rows.map(toRequestView);
}

/** Your own calendar (TASK-039): your approved and pending leave — nobody else's. */
export async function getMyCalendar(
  userId: string,
  range: { from: ISODate; to: ISODate },
  sql: postgres.Sql = getDb(),
): Promise<LeaveRequestView[]> {
  const rows = await sql<RequestViewRow[]>`
    ${selectRequestViews(sql)}
    where r.user_id = ${userId}
      and ${calendarLeave(sql, range)}
    order by r.start_date, r.id`;
  return rows.map(toRequestView);
}

/** At most this many events in one calendar export (TASK-050) — a bound, never a whole table. */
export const CALENDAR_EXPORT_LIMIT = 500;

/**
 * The Calendar page's "Add to calendar" (TASK-050): approved leave from `today` (Manila) on, in
 * the tab's own scope — the same people as getMyCalendar / getTeamCalendar / getReviewCalendar,
 * in the query (rule 1): `mine` is your own; `team` is a manager's current direct reports or, for
 * HR, current staff with no manager — and yours either way. An employee has no team tab, so
 * `team` from an employee is their own. Pending leave is left out: it may still be rejected.
 */
export async function getCalendarExport(
  viewer: ApproverIdentity,
  view: 'mine' | 'team',
  sql: postgres.Sql = getDb(),
  { today = todayISO(), limit = CALENDAR_EXPORT_LIMIT }: { today?: ISODate; limit?: number } = {},
): Promise<LeaveRequestView[]> {
  const scope =
    view === 'team' && viewer.role === 'manager'
      ? sql`((u.manager_id = ${viewer.id} and u.deactivated_at is null) or r.user_id = ${viewer.id})`
      : view === 'team' && viewer.role === 'hr_admin'
        ? sql`((u.manager_id is null and u.deactivated_at is null) or r.user_id = ${viewer.id})`
        : sql`r.user_id = ${viewer.id}`;
  const rows = await sql<RequestViewRow[]>`
    ${selectRequestViews(sql)}
    where ${scope}
      and r.status = 'approved'
      and not r.is_deleted
      and r.end_date >= ${today}
    order by r.start_date, r.id
    limit ${limit}`;
  return rows.map(toRequestView);
}

interface LockedRequestRow {
  id: string;
  userId: string;
  leaveTypeId: string;
  tracksBalance: boolean;
  status: LeaveStatus;
  credited: boolean;
  startDate: string;
  endDate: string;
  days: number;
}

/**
 * Approves or rejects a request (US-03), in one transaction:
 *
 * 1. Locks the request through the approver's scope (`pendingScope`, AGENTS.md rule 1).
 *    No row → 403 — the same answer for an unknown id, another team's request, your own
 *    request, or a soft-deleted one, so the response never reveals that a request exists.
 * 2. Already decided → 409. The row lock serialises concurrent decisions, so the second
 *    one sees the first and the balance is never decremented twice.
 * 3. Sets the decision. On approve, decrements only the request's own leave type balance
 *    (US-08) by the stored `days` column; untracked types (Unpaid) are never touched.
 *    A tracked type with no balance row gets one (it goes negative, and was never accrued,
 *    so `updated_at` is null). The balance may go negative: the approver saw the shortfall.
 *    `updated_at` is never changed here — it means "last accrual".
 * 4. Writes the `approved` / `rejected` audit row (rule 3).
 *
 * "The employee is notified" (US-03): the decision shows on their My requests and dashboard,
 * with the decider and any reason. `leave_request.decided` is the hook for email later.
 */
export async function decideLeaveRequest(
  approver: ApproverIdentity,
  requestId: string,
  decision: DecisionInput,
  sql: postgres.Sql = getDb(),
): Promise<DecisionOutcome> {
  assertApprover(approver);
  const status = decision.decision === 'approve' ? 'approved' : 'rejected';

  const outcome = await sql.begin(async (tx) => {
    const [request] = await tx<LockedRequestRow[]>`
      select
        r.id,
        r.user_id as "userId",
        r.leave_type_id as "leaveTypeId",
        lt.tracks_balance as "tracksBalance",
        lt.credited,
        r.start_date::text as "startDate",
        r.end_date::text as "endDate",
        r.days::float8 as days,
        r.status
      from leave_requests r
      join users u on u.id = r.user_id
      join leave_types lt on lt.id = r.leave_type_id
      where r.id = ${requestId}
        and ${pendingScope(tx, approver)}
        and not r.is_deleted
      for no key update of r`;
    if (!request) {
      throw new AppError('FORBIDDEN', 'You can’t decide this request');
    }
    if (request.status !== 'pending') {
      throw new AppError('CONFLICT', `This request was already ${request.status}`);
    }
    // CTO: still earned? Credits may have expired, or been spent by leave approved since it was
    // submitted (TASK-048). Checked against approved leave only, in this transaction.
    if (request.credited && status === 'approved') {
      await assertCtoCovers(
        tx,
        request.userId,
        {
          id: request.id,
          startDate: request.startDate,
          endDate: request.endDate,
          days: request.days,
        },
        ['approved'],
        (covered) =>
          new AppError(
            'CONFLICT',
            `Only ${formatDays(covered)} of CTO can cover these dates now — credits expired or were used since it was requested. Reject it instead.`,
          ),
      );
    }

    await tx`
      update leave_requests
      set status = ${status},
          decided_by = ${approver.id},
          decided_at = now(),
          decision_reason = ${decision.decision === 'reject' ? decision.reason : null}
      where id = ${request.id}`;

    let balance: number | null = null;
    if (request.tracksBalance) {
      if (status === 'approved') {
        // `days` is read in SQL (the generated column, #15). updated_at stays as it is.
        const [row] = await tx<[{ balance: number }]>`
          insert into leave_balances (user_id, leave_type_id, balance, updated_at)
          select r.user_id, r.leave_type_id, -r.days, null
          from leave_requests r
          where r.id = ${request.id}
          on conflict (user_id, leave_type_id) do update
            set balance = leave_balances.balance + excluded.balance -- excluded.balance = -days
          returning balance::float8 as balance`;
        balance = row.balance;
      } else {
        const [row] = await tx<{ balance: number }[]>`
          select balance::float8 as balance
          from leave_balances
          where user_id = ${request.userId} and leave_type_id = ${request.leaveTypeId}`;
        balance = row?.balance ?? 0;
      }
    }

    // BR-04 / AGENTS.md rule 3: the audit row commits with the decision or not at all.
    await tx`
      insert into audit_log (leave_request_id, actor_id, action)
      values (${request.id}, ${approver.id}, ${status})`;

    return { requestId: request.id, status, balance } satisfies DecisionOutcome;
  });

  logger.info(
    { requestId, decision: status, approverId: approver.id, approverRole: approver.role },
    'leave_request.decided',
  );
  return outcome;
}
