import type postgres from 'postgres';
import { getDb } from '@/lib/db/client';
import { type CtoAuditEntry, type CtoAuditReport, type Role } from '@/lib/types/domain';
import { APP_TIME_ZONE } from '@/lib/utils/dates';
import { type AuditQuery } from '@/lib/validation/audit';
import {
  AUDIT_PAGE_SIZE,
  CURSOR_AT_FORMAT,
  toPage,
  type Cursor,
} from '@/lib/validation/pagination';

/**
 * HR's CTO record (TASK-048, BR-04): every credit — granted by a manager or HR, or from an approved
 * claim — and every rejected claim, newest first, with the audit report's own filters (employee,
 * Philippine days). `audit_log` rows must belong to a leave request, so CTO's record lives in
 * `cto_credits` and `cto_claims` (both kept, never deleted) and is read here. CTO leave taken is in
 * the audit report itself, as leave. HR only (the page and route are behind `/audit`).
 */

interface Row {
  id: string;
  kind: CtoAuditEntry['kind'];
  employeeId: string;
  employeeName: string;
  days: number;
  workedOn: string;
  expiresOn: string | null;
  reason: string;
  decisionReason: string | null;
  byId: string;
  byName: string;
  byRole: Role;
  occurredAt: Date;
  occurredAtExact: string;
  remaining: number;
}

/** Credits and rejected claims, as one list (a CTE): every query below starts from it. */
function entriesCte(sql: postgres.Sql) {
  return sql`
    with entries as (
      select c.id,
        case when c.claim_id is null then 'granted' else 'claim_approved' end as kind,
        c.user_id, c.days, c.worked_on, c.expires_on, c.reason, null::text as decision_reason,
        c.granted_by as by_id, c.created_at as occurred_at
      from cto_credits c
      union all
      select k.id, 'claim_rejected', k.user_id, k.days, k.worked_on, null, k.reason,
        k.decision_reason, k.decided_by, k.decided_at
      from cto_claims k
      where k.status = 'rejected'
    )`;
}

/** The report's filters: the employee, and Philippine days on when it happened. */
function filters(sql: postgres.Sql, query: AuditQuery) {
  return sql`
    ${query.userId ? sql`and x.user_id = ${query.userId}` : sql``}
    ${query.from ? sql`and x.occurred_at >= (${query.from}::date)::timestamp at time zone ${APP_TIME_ZONE}` : sql``}
    ${query.to ? sql`and x.occurred_at < (${query.to}::date + 1)::timestamp at time zone ${APP_TIME_ZONE}` : sql``}`;
}

function selectEntries(
  sql: postgres.Sql,
  query: AuditQuery,
  { cursor, limit, withCount }: { cursor?: Cursor; limit: number; withCount: boolean },
) {
  return sql<Row[]>`
    ${entriesCte(sql)}
    select
      x.id,
      x.kind,
      e.id as "employeeId",
      e.name as "employeeName",
      x.days::float8 as days,
      x.worked_on::text as "workedOn",
      x.expires_on::text as "expiresOn",
      x.reason,
      x.decision_reason as "decisionReason",
      b.id as "byId",
      b.name as "byName",
      b.role as "byRole",
      x.occurred_at as "occurredAt",
      to_char(x.occurred_at at time zone 'UTC', ${CURSOR_AT_FORMAT}) as "occurredAtExact",
      ${withCount ? sql`count(*) over ()::int` : sql`0`} as remaining
    from entries x
    join users e on e.id = x.user_id
    join users b on b.id = x.by_id
    where true
      ${filters(sql, query)}
      ${cursor ? sql`and (x.occurred_at, x.id) < (${cursor.at}::text::timestamptz, ${cursor.id}::uuid)` : sql``}
    order by x.occurred_at desc, x.id desc
    limit ${limit + 1}`;
}

const toEntry = (row: Row): CtoAuditEntry => ({
  id: row.id,
  kind: row.kind,
  employee: { id: row.employeeId, name: row.employeeName },
  days: row.days,
  workedOn: row.workedOn,
  expiresOn: row.expiresOn,
  reason: row.reason,
  decisionReason: row.decisionReason,
  by: { id: row.byId, name: row.byName, role: row.byRole },
  occurredAt: row.occurredAt.toISOString(),
});

export async function getCtoAudit(
  query: AuditQuery,
  { limit = AUDIT_PAGE_SIZE, cursor }: { limit?: number; cursor?: Cursor } = {},
  sql: postgres.Sql = getDb(),
): Promise<CtoAuditReport> {
  const [rows, all] = await Promise.all([
    selectEntries(sql, query, { cursor, limit, withCount: true }),
    // On a later page, the window count only sees this page onwards: count them all, in SQL.
    cursor
      ? sql<[{ count: number }]>`
          ${entriesCte(sql)}
          select count(*)::int as count from entries x where true ${filters(sql, query)}`
      : Promise.resolve(null),
  ]);
  const remaining = rows[0]?.remaining ?? 0;
  const total = all?.[0].count ?? remaining;
  const page = toPage(rows, limit, toEntry, (row) => ({ at: row.occurredAtExact, id: row.id }));
  return {
    entries: page.items,
    total,
    first: page.items.length > 0 ? total - remaining + 1 : 0,
    nextCursor: page.nextCursor,
  };
}

/** Every entry for `query`, a batch at a time along the same keyset (the CSV export). */
export async function* ctoAuditInBatches(
  query: AuditQuery,
  sql: postgres.Sql = getDb(),
  batchSize = 500,
): AsyncGenerator<CtoAuditEntry[]> {
  let cursor: Cursor | undefined;
  for (;;) {
    const rows = await selectEntries(sql, query, { cursor, limit: batchSize, withCount: false });
    const batch = rows.slice(0, batchSize);
    if (batch.length > 0) yield batch.map(toEntry);
    if (rows.length <= batchSize) return;
    const last = batch[batch.length - 1]!;
    cursor = { at: last.occurredAtExact, id: last.id };
  }
}
