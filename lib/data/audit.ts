import type postgres from 'postgres';
import { getDb } from '@/lib/db/client';
import {
  type AuditAction,
  type AuditEntryView,
  type AuditReport,
  type LeaveStatus,
  type OrgStats,
  type Role,
} from '@/lib/types/domain';
import { APP_TIME_ZONE } from '@/lib/utils/dates';
import { type AuditQuery } from '@/lib/validation/audit';
import {
  AUDIT_PAGE_SIZE,
  CURSOR_AT_FORMAT,
  toPage,
  type Cursor,
} from '@/lib/validation/pagination';

/**
 * The HR audit report (TASK-015, US-05 / BR-04) and the HR dashboard counts. Server-only;
 * callers check the hr_admin role first (the page via requireRole, the API in the handler).
 *
 * - Soft-deleted requests are excluded in SQL (`not r.is_deleted`) and never purged — the
 *   report counts them separately so HR can see they are retained (US-05 AC2).
 * - No time cutoff: records go back as far as they exist (3+ years, BR-04), 100 a page, newest
 *   first, every one reachable (keyset pages since TASK-024; it was capped at the newest 500).
 * - `from` / `to` are Philippine calendar days (APP_TIME_ZONE), both ends included (TASK-038): a
 *   decision at 07:00 on the 1st in Manila is on the 1st, though it is the 31st in UTC.
 */

interface AuditRow {
  id: string;
  leaveRequestId: string;
  actorId: string;
  action: AuditAction;
  occurredAt: Date;
  occurredAtExact: string;
  actorName: string;
  actorRole: Role;
  employeeId: string;
  employeeName: string;
  startDate: string;
  endDate: string;
  status: LeaveStatus;
  decidedBy: string | null;
  decidedAt: Date | null;
  deciderName: string | null;
  leaveTypeId: string;
  leaveTypeName: string;
  tracksBalance: boolean;
  /** Matching entries from this page's first one to the end. */
  remaining: number;
}

/** The WHERE conditions shared by the report and its "retained, not shown" count. */
function filters(sql: postgres.Sql, query: AuditQuery) {
  return sql`
    ${query.userId ? sql`and r.user_id = ${query.userId}` : sql``}
    ${query.from ? sql`and a.occurred_at >= (${query.from}::date)::timestamp at time zone ${APP_TIME_ZONE}` : sql``}
    ${query.to ? sql`and a.occurred_at < (${query.to}::date + 1)::timestamp at time zone ${APP_TIME_ZONE}` : sql``}`;
}

/**
 * The report's rows, newest first, `limit + 1` of them from `cursor` on (the extra row says
 * whether there is more). One SELECT for the screen, the per-employee API and the CSV export, so
 * the file and the screen can't disagree (TASK-037).
 */
function selectAuditEntries(
  sql: postgres.Sql,
  query: AuditQuery,
  { cursor, limit, withCount }: { cursor?: Cursor; limit: number; withCount: boolean },
) {
  return sql<AuditRow[]>`
    select
      a.id,
      a.leave_request_id as "leaveRequestId",
      a.actor_id as "actorId",
      a.action,
      a.occurred_at as "occurredAt",
      to_char(a.occurred_at at time zone 'UTC', ${CURSOR_AT_FORMAT}) as "occurredAtExact",
      actor.name as "actorName",
      actor.role as "actorRole",
      e.id as "employeeId",
      e.name as "employeeName",
      r.start_date::text as "startDate",
      r.end_date::text as "endDate",
      r.status,
      r.decided_by as "decidedBy",
      r.decided_at as "decidedAt",
      d.name as "deciderName",
      lt.id as "leaveTypeId",
      lt.name as "leaveTypeName",
      lt.tracks_balance as "tracksBalance",
      -- Window functions run before LIMIT: the matches from this page to the end. The export
      -- skips it: recounting the rest on every batch would make a large export quadratic.
      ${withCount ? sql`count(*) over ()::int` : sql`0`} as remaining
    from audit_log a
    join leave_requests r on r.id = a.leave_request_id
    join users e on e.id = r.user_id
    join users actor on actor.id = a.actor_id
    join leave_types lt on lt.id = r.leave_type_id
    left join users d on d.id = r.decided_by
    where not r.is_deleted
      ${filters(sql, query)}
      ${cursor ? sql`and (a.occurred_at, a.id) < (${cursor.at}::text::timestamptz, ${cursor.id}::uuid)` : sql``}
    order by a.occurred_at desc, a.id desc
    limit ${limit + 1}`;
}

export async function getAuditReport(
  query: AuditQuery,
  { limit = AUDIT_PAGE_SIZE, cursor }: { limit?: number; cursor?: Cursor } = {},
  sql: postgres.Sql = getDb(),
): Promise<AuditReport> {
  const [rows, [deleted], [all]] = await Promise.all([
    selectAuditEntries(sql, query, { cursor, limit, withCount: true }),
    sql<[{ count: number }]>`
      select count(distinct r.id)::int as count
      from audit_log a
      join leave_requests r on r.id = a.leave_request_id
      where r.is_deleted
        ${filters(sql, query)}`,
    // On a later page, the window count only sees this page onwards: count them all once.
    cursor
      ? sql<[{ count: number }]>`
          select count(*)::int as count
          from audit_log a
          join leave_requests r on r.id = a.leave_request_id
          where not r.is_deleted
            ${filters(sql, query)}`
      : Promise.resolve([null]),
  ]);

  const remaining = rows[0]?.remaining ?? 0;
  const total = all?.count ?? remaining;
  const page = toPage(rows, limit, toAuditEntry, (row) => ({
    at: row.occurredAtExact,
    id: row.id,
  }));
  return {
    entries: page.items,
    total,
    first: page.items.length > 0 ? total - remaining + 1 : 0,
    nextCursor: page.nextCursor,
    retainedDeleted: deleted.count,
  };
}

/** Rows per batch for the CSV export: memory stays flat at any size (TASK-037 AC4). */
export const AUDIT_EXPORT_BATCH_SIZE = 500;

/**
 * Every entry the report would show for `query` — same filters, same order, soft-deleted
 * requests left out — a batch at a time, walking the report's keyset cursor (TASK-024). Each
 * batch is its own query, so no server-side cursor pins a pooled connection. Nothing is loaded
 * whole; an empty result yields nothing.
 */
export async function* auditEntriesInBatches(
  query: AuditQuery,
  { batchSize = AUDIT_EXPORT_BATCH_SIZE }: { batchSize?: number } = {},
  sql: postgres.Sql = getDb(),
): AsyncGenerator<AuditEntryView[]> {
  let cursor: Cursor | undefined;
  for (;;) {
    const rows = await selectAuditEntries(sql, query, {
      cursor,
      limit: batchSize,
      withCount: false,
    });
    const batch = rows.slice(0, batchSize);
    const last = batch.at(-1);
    if (last) yield batch.map(toAuditEntry);
    if (rows.length <= batchSize || !last) return;
    cursor = { at: last.occurredAtExact, id: last.id };
  }
}

function toAuditEntry(row: AuditRow): AuditEntryView {
  return {
    id: row.id,
    leaveRequestId: row.leaveRequestId,
    actorId: row.actorId,
    action: row.action,
    occurredAt: row.occurredAt.toISOString(),
    actor: { id: row.actorId, name: row.actorName, role: row.actorRole },
    employee: { id: row.employeeId, name: row.employeeName },
    request: {
      id: row.leaveRequestId,
      startDate: row.startDate,
      endDate: row.endDate,
      status: row.status,
      decidedBy: row.decidedBy,
      decidedAt: row.decidedAt?.toISOString() ?? null,
      leaveType: { id: row.leaveTypeId, name: row.leaveTypeName, tracksBalance: row.tracksBalance },
      decider:
        row.decidedBy && row.deciderName ? { id: row.decidedBy, name: row.deciderName } : null,
    },
  };
}

/** The HR dashboard's organisation panel (#27). "This month" is the Manila month of `now`. */
export async function getOrgStats(
  now: Date = new Date(),
  sql: postgres.Sql = getDb(),
): Promise<OrgStats> {
  const [stats] = await sql<[OrgStats]>`
    with month as (
      -- A local month start (timestamp without zone), turned back into a moment below.
      select date_trunc('month', ${now}::timestamptz at time zone ${APP_TIME_ZONE}) as start
    )
    select
      (select count(*) from users where deactivated_at is null)::int as headcount,
      (select count(*) from leave_requests
        where status = 'pending' and not is_deleted)::int as pending,
      (select count(*) from leave_requests, month
        where status in ('approved', 'rejected')
          and not is_deleted
          and decided_at >= month.start at time zone ${APP_TIME_ZONE}
          and decided_at < (month.start + interval '1 month') at time zone ${APP_TIME_ZONE})::int
        as "decidedThisMonth",
      (select count(*) from audit_log a
        join leave_requests r on r.id = a.leave_request_id
        where not r.is_deleted)::int as "auditEntries"`;
  return stats;
}
