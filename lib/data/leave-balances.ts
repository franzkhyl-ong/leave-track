import type postgres from 'postgres';
import { getDb } from '@/lib/db/client';
import { getCtoCredits } from '@/lib/data/cto';
import { type ISODate, type ISODateTime, type LeaveBalanceSummary } from '@/lib/types/domain';
import { todayISO } from '@/lib/utils/dates';

/**
 * Balance reads (TASK-012, US-02). Server-only. Always scoped to one user in SQL.
 */

interface BalanceRow {
  id: string;
  name: string;
  tracksBalance: boolean;
  credited: boolean;
  balance: number | null;
  updatedAt: Date | null;
  pending: number;
}

/**
 * One summary per leave type for `userId`:
 * - `confirmed` — the balance as of the last accrual (US-02 AC1); 0 when a tracked type has
 *   no balance row yet, `null` for untracked types (Unpaid, US-08 AC2).
 * - `pending` — days in this user's still-pending, non-deleted requests, from the generated
 *   `leave_requests.days` column. Shown separately, never deducted (US-02 AC2).
 * - `asOf` — the last accrual into that balance (`updated_at`, written only by the accrual job,
 *   TASK-017); `null` for a row a decision created that has never been accrued.
 * - CTO (credited, TASK-045): `confirmed` is the unexpired, unused credit (lib/data/cto.ts) as of
 *   Manila's `today`; it never has a balance row and never an "as of" accrual.
 */
export async function getBalanceSummaries(
  userId: string,
  sql: postgres.Sql = getDb(),
  { today = todayISO() }: { today?: ISODate } = {},
): Promise<LeaveBalanceSummary[]> {
  const rows = await sql<BalanceRow[]>`
    select
      lt.id,
      lt.name,
      lt.tracks_balance as "tracksBalance",
      lt.credited,
      b.balance::float8 as balance,
      b.updated_at as "updatedAt",
      coalesce((
        select sum(r.days)
        from leave_requests r
        where r.user_id = ${userId}
          and r.leave_type_id = lt.id
          and r.status = 'pending'
          and not r.is_deleted
      ), 0)::float8 as pending
    from leave_types lt
    left join leave_balances b on b.leave_type_id = lt.id and b.user_id = ${userId}
    -- The migrations seed fixed IDs in display order: Vacation, Sick, Unpaid, CTO.
    order by lt.id`;
  // Only read the ledger when there is a credited type (there is one: CTO).
  const cto = rows.some((row) => row.credited) ? await getCtoCredits(userId, sql, { today }) : null;

  return rows.map((row) => ({
    leaveType: {
      id: row.id,
      name: row.name,
      tracksBalance: row.tracksBalance,
      credited: row.credited,
    },
    confirmed: row.tracksBalance ? (row.balance ?? 0) : row.credited ? (cto?.available ?? 0) : null,
    pending: row.pending,
    asOf: row.tracksBalance && row.updatedAt ? row.updatedAt.toISOString() : null,
    ...(row.credited ? { nextExpiry: cto?.nextExpiry ?? null } : {}),
  }));
}

/** The most recent accrual across a user's balances, or `null` if none has run yet. */
export function latestAccrualAt(balances: LeaveBalanceSummary[]): ISODateTime | null {
  return balances.reduce<ISODateTime | null>(
    (latest, { asOf }) => (asOf && (!latest || asOf > latest) ? asOf : latest),
    null,
  );
}
