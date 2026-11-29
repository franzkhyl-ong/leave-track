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
import { type AuditQuery } from '@/lib/validation/audit';

/**
 * The HR audit report (TASK-015, US-05 / BR-04) and the HR dashboard counts. Server-only;
 * callers check the hr_admin role first (the page via requireRole, the API in the handler).
 *
 * - Soft-deleted requests are excluded in SQL (`not r.is_deleted`) and never purged — the
 *   report counts them separately so HR can see they are retained (US-05 AC2).
 * - No time cutoff: records go back as far as they exist (3+ years, BR-04).
 * - `from` / `to` are UTC calendar days, both ends included.
 */

/** The report shows the newest entries only; narrower filters show the rest (paging: #22). */
export const AUDIT_REPORT_LIMIT = 500;

interface AuditRow {
  id: string;
  leaveRequestId: string;
  actorId: string;
  action: AuditAction;
  occurredAt: Date;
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
  total: number;
}

/** The WHERE conditions shared by the report and its "retained, not shown" count. */
function filters(sql: postgres.Sql, query: AuditQuery) {
  return sql`
    ${query.userId ? sql`and r.user_id = ${query.userId}` : sql``}
    ${query.from ? sql`and a.occurred_at >= (${query.from}::date)::timestamp at time zone 'UTC'` : sql``}
    ${query.to ? sql`and a.occurred_at < (${query.to}::date + 1)::timestamp at time zone 'UTC'` : sql``}`;
}

export async function getAuditReport(
  query: AuditQuery,
  { limit = AUDIT_REPORT_LIMIT }: { limit?: number } = {},
  sql: postgres.Sql = getDb(),
): Promise<AuditReport> {
  const [rows, [deleted]] = await Promise.all([
    sql<AuditRow[]>`
      select
        a.id,
        a.leave_request_id as "leaveRequestId",
        a.actor_id as "actorId",
        a.action,
        a.occurred_at as "occurredAt",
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
        -- Window functions run before LIMIT: this is the match count before the cap.
        count(*) over ()::int as total
      from audit_log a
      join leave_requests r on r.id = a.leave_request_id
      join users e on e.id = r.user_id
      join users actor on actor.id = a.actor_id
      join leave_types lt on lt.id = r.leave_type_id
      left join users d on d.id = r.decided_by
      where not r.is_deleted
        ${filters(sql, query)}
      order by a.occurred_at desc, a.id
      limit ${limit}`,
    sql<[{ count: number }]>`
      select count(distinct r.id)::int as count
      from audit_log a
      join leave_requests r on r.id = a.leave_request_id
      where r.is_deleted
        ${filters(sql, query)}`,
  ]);

  const total = rows[0]?.total ?? 0;
  return {
    entries: rows.map(toAuditEntry),
    total,
    truncated: total > rows.length,
    retainedDeleted: deleted.count,
  };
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

/** The HR dashboard's organisation panel (#27). "This month" is the UTC month of `now`. */
export async function getOrgStats(
  now: Date = new Date(),
  sql: postgres.Sql = getDb(),
): Promise<OrgStats> {
  const [stats] = await sql<[OrgStats]>`
    with month as (
      select date_trunc('month', ${now}::timestamptz at time zone 'UTC') as start
    )
    select
      (select count(*) from users where deactivated_at is null)::int as headcount,
      (select count(*) from leave_requests
        where status = 'pending' and not is_deleted)::int as pending,
      (select count(*) from leave_requests, month
        where status <> 'pending'
          and not is_deleted
          and decided_at >= month.start at time zone 'UTC'
          and decided_at < (month.start + interval '1 month') at time zone 'UTC')::int
        as "decidedThisMonth",
      (select count(*) from audit_log a
        join leave_requests r on r.id = a.leave_request_id
        where not r.is_deleted)::int as "auditEntries"`;
  return stats;
}
