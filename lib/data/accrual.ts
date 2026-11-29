import type postgres from 'postgres';
import { getDb } from '@/lib/db/client';
import { logger } from '@/lib/logger';
import { type ISODate } from '@/lib/types/domain';

/**
 * Monthly balance accrual (TASK-017, US-07, ADR-LeaveTrack-E002). Server-only.
 */

const log = logger.child({ module: 'accrual' });

export interface AccrualResult {
  /** First day of the month this run is for (UTC). */
  period: ISODate;
  /** `false` when the month was already accrued — the run changed nothing (AC2). */
  accrued: boolean;
  balancesUpdated: number;
  /** Earlier runs exist but last month has none: that month was never accrued (#38). */
  previousPeriodMissing: boolean;
}

/** The first day of `at`'s month, in UTC — the ledger's period. */
export function accrualPeriod(at: Date): ISODate {
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * Accrues the month containing `at`, once, in one transaction (AGENTS.md rule 5):
 *
 * 1. Claims the month in `accrual_runs`. Already there → no-op. A concurrent run blocks on the
 *    primary key until this one commits, then finds the month taken; if this one rolls back,
 *    the other claims it.
 * 2. Adds each policy's `accrual_per_month` to its own balance, for types that track one
 *    (US-08: Unpaid is never touched). A policy with no balance row yet gets one — a new hire
 *    still accrues. `updated_at` becomes the run time: it means "as of the last accrual", and
 *    accrual is its only writer.
 * 3. Records how many balances changed on the ledger row.
 *
 * Only the current month is accrued; a missed month is reported, not caught up (#38).
 */
export async function runMonthlyAccrual(
  { at = new Date() }: { at?: Date } = {},
  sql: postgres.Sql = getDb(),
): Promise<AccrualResult> {
  const period = accrualPeriod(at);

  const result = await sql.begin(async (tx) => {
    const claimed = await tx`
      insert into accrual_runs (period) values (${period})
      on conflict (period) do nothing
      returning period`;
    if (claimed.count === 0) {
      return { period, accrued: false, balancesUpdated: 0, previousPeriodMissing: false };
    }

    const updated = await tx`
      insert into leave_balances (user_id, leave_type_id, balance, updated_at)
      select p.user_id, p.leave_type_id, p.accrual_per_month, now()
      from leave_policies p
      join leave_types t on t.id = p.leave_type_id and t.tracks_balance
      join users u on u.id = p.user_id and u.deactivated_at is null -- leavers stop accruing
      on conflict (user_id, leave_type_id) do update
        set balance = leave_balances.balance + excluded.balance,
            updated_at = excluded.updated_at`;

    await tx`
      update accrual_runs set balances_updated = ${updated.count}
      where period = ${period}`;

    const [history] = await tx<[{ hasEarlier: boolean; hasPrevious: boolean }]>`
      select
        exists (select 1 from accrual_runs where period < ${period}) as "hasEarlier",
        exists (
          select 1 from accrual_runs
          where period = (${period}::date - interval '1 month')::date
        ) as "hasPrevious"`;

    return {
      period,
      accrued: true,
      balancesUpdated: updated.count,
      previousPeriodMissing: history.hasEarlier && !history.hasPrevious,
    };
  });

  if (result.previousPeriodMissing) {
    log.warn({ period }, 'Accrual: the previous month was never accrued');
  }
  log.info(
    { period, accrued: result.accrued, updated: result.balancesUpdated },
    result.accrued ? 'Accrual completed' : 'Accrual skipped: month already accrued',
  );
  return result;
}
