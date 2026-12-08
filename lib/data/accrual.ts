import type postgres from 'postgres';
import { getDb } from '@/lib/db/client';
import { logger } from '@/lib/logger';
import {
  type AccrualPreview,
  type AccrualPreviewRow,
  type AccrualResult,
  type ISODate,
  type ISODateTime,
} from '@/lib/types/domain';

export type { AccrualPreview, AccrualPreviewRow, AccrualResult };

/**
 * Monthly balance accrual (TASK-017, US-07, ADR-LeaveTrack-E002). Server-only.
 */

const log = logger.child({ module: 'accrual' });

/**
 * At most this many missed months are caught up in one run. More means something unusual (a
 * project paused for a year, a bad ledger row): the run fails loudly instead of trying to do it
 * all in one transaction that could time out and roll back every day. README: "Accrual: check and
 * re-run" says what to do.
 */
export const MAX_CATCH_UP_MONTHS = 12;

/** The latest month accrued, and when — for the HR dashboard's Monitoring card. */
export interface LastAccrualRun {
  period: ISODate;
  ranAt: ISODateTime;
}

/** The first day of `at`'s month, in UTC — the ledger's period. */
export function accrualPeriod(at: Date): ISODate {
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/** The months strictly between two periods (first days of months, UTC), oldest first. */
export function monthsBetween(after: ISODate, before: ISODate): ISODate[] {
  const months: ISODate[] = [];
  const cursor = new Date(`${after}T00:00:00Z`);
  for (;;) {
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    const month = accrualPeriod(cursor);
    if (month >= before) return months;
    months.push(month);
  }
}

/**
 * Who accrues what (rules 6 and 7): every policy for a type that tracks a balance (never Unpaid),
 * for current staff (leavers stop accruing). One definition for the run and its preview
 * (TASK-052), so the preview can't promise something the run doesn't do.
 */
function accruingPolicies(sql: postgres.Sql | postgres.TransactionSql) {
  return sql`
    from leave_policies p
    join leave_types t on t.id = p.leave_type_id and t.tracks_balance
    join users u on u.id = p.user_id and u.deactivated_at is null`;
}

/** Adds each policy's monthly rate to its balance, once. Returns the balance rows changed. */
async function accrueOnce(tx: postgres.TransactionSql): Promise<number> {
  const updated = await tx`
    insert into leave_balances (user_id, leave_type_id, balance, updated_at)
    select p.user_id, p.leave_type_id, p.accrual_per_month, now()
    ${accruingPolicies(tx)}
    on conflict (user_id, leave_type_id) do update
      set balance = leave_balances.balance + excluded.balance,
          updated_at = excluded.updated_at`;
  return updated.count;
}

/**
 * Accrues the month containing `at`, once, in one transaction (AGENTS.md rule 5):
 *
 * 1. Claims the month in `accrual_runs`. Already there → no-op. A concurrent run blocks on the
 *    primary key until this one commits, then finds the month taken; if this one rolls back,
 *    the other claims it.
 * 2. Catches up missed months first (#38, ADR-E002 amendment 6): every month between the latest
 *    one accrued and this one gets its own ledger row and one accrual, oldest first. Never before
 *    the first run ever — an empty ledger has nothing to catch up. At most 12 months; more fails
 *    the run (see MAX_CATCH_UP_MONTHS). Today's rates apply (no proration). A caught-up row is
 *    recognisable: its `ran_at` is in a later month.
 * 3. Adds each policy's `accrual_per_month` to its own balance, for types that track one
 *    (US-08: Unpaid is never touched). A policy with no balance row yet gets one — a new hire
 *    still accrues. `updated_at` becomes the run time: it means "as of the last accrual", and
 *    accrual is its only writer.
 * 4. Records how many balances changed on each ledger row.
 *
 * All or nothing: if anything fails, no month is claimed and no balance changes, so the next
 * run tries every one of them again.
 */
export async function runMonthlyAccrual(
  { at = new Date() }: { at?: Date } = {},
  sql: postgres.Sql = getDb(),
): Promise<AccrualResult> {
  const period = accrualPeriod(at);

  const result = await sql.begin(async (tx): Promise<AccrualResult> => {
    const claimed = await tx`
      insert into accrual_runs (period) values (${period})
      on conflict (period) do nothing
      returning period`;
    if (claimed.count === 0) {
      return { period, accrued: false, balancesUpdated: 0, caughtUp: [] };
    }

    const [{ latest }] = await tx<[{ latest: ISODate | null }]>`
      select max(period)::text as latest from accrual_runs where period < ${period}`;
    const caughtUp = latest ? monthsBetween(latest, period) : [];
    if (caughtUp.length > MAX_CATCH_UP_MONTHS) {
      throw new Error(
        `Accrual: ${caughtUp.length} months missed since ${latest} — more than ${MAX_CATCH_UP_MONTHS}, so nothing was caught up. Decide which to accrue (README, "Accrual: check and re-run").`,
      );
    }
    for (const month of caughtUp) {
      // A plain insert: the month is free (it's after the latest one), so a conflict is a bug.
      await tx`insert into accrual_runs (period) values (${month})`;
      const count = await accrueOnce(tx);
      await tx`update accrual_runs set balances_updated = ${count} where period = ${month}`;
    }

    const count = await accrueOnce(tx);
    await tx`update accrual_runs set balances_updated = ${count} where period = ${period}`;
    return { period, accrued: true, balancesUpdated: count, caughtUp };
  });

  if (result.caughtUp.length > 0) {
    log.warn({ period, caughtUp: result.caughtUp }, 'Accrual: caught up missed months');
  }
  log.info(
    { period, accrued: result.accrued, updated: result.balancesUpdated },
    result.accrued ? 'Accrual completed' : 'Accrual skipped: month already accrued',
  );
  return result;
}

/** The latest month accrued and when it ran, or null before the first run. */
export async function getLastAccrualRun(
  sql: postgres.Sql = getDb(),
): Promise<LastAccrualRun | null> {
  const [row] = await sql<{ period: ISODate; ranAt: Date }[]>`
    select period::text as period, ran_at as "ranAt"
    from accrual_runs order by period desc limit 1`;
  return row ? { period: row.period, ranAt: row.ranAt.toISOString() } : null;
}

/** The first day of the month after `now`'s, in UTC — the period an early run accrues (TASK-052). */
export function nextAccrualPeriod(now: Date = new Date()): ISODate {
  return accrualPeriod(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)));
}

/** At most this many preview rows: a bound, never a whole table (staff × tracked types is far less). */
export const ACCRUAL_PREVIEW_LIMIT = 5_000;

/**
 * What a run for `period` would add, written nowhere (TASK-052): the same people, types and rates
 * as accrueOnce (accruingPolicies), and the months it would catch up first, so `after` is exactly
 * what the run leaves. A claimed month adds nothing.
 */
export async function previewAccrual(
  period: ISODate,
  sql: postgres.Sql = getDb(),
  { limit = ACCRUAL_PREVIEW_LIMIT }: { limit?: number } = {},
): Promise<AccrualPreview> {
  // One read-only snapshot, so the ledger and the rows can't disagree if a run commits between
  // the two reads (code review).
  return sql.begin('isolation level repeatable read read only', (tx) =>
    readPreview(tx, period, limit),
  ) as Promise<AccrualPreview>;
}

async function readPreview(
  sql: postgres.TransactionSql,
  period: ISODate,
  limit: number,
): Promise<AccrualPreview> {
  const [ledger] = await sql<[{ claimed: boolean; latest: ISODate | null }]>`
    select
      exists (select 1 from accrual_runs where period = ${period}) as claimed,
      (select max(period)::text from accrual_runs where period < ${period}) as latest`;
  const claimed = ledger.claimed;
  const catchUp = !claimed && ledger.latest ? monthsBetween(ledger.latest, period) : [];
  // A run refuses more than MAX_CATCH_UP_MONTHS missed months, and so adds nothing (code review).
  const tooFarBehind = catchUp.length > MAX_CATCH_UP_MONTHS;
  const months = claimed || tooFarBehind ? 0 : 1 + catchUp.length;
  const rows = await sql<AccrualPreviewRow[]>`
    select
      u.id as "userId",
      u.name,
      t.name as "leaveType",
      coalesce(b.balance, 0)::float8 as now,
      p.accrual_per_month::float8 as rate,
      (coalesce(b.balance, 0) + p.accrual_per_month * ${months})::float8 as after
    ${accruingPolicies(sql)}
    left join leave_balances b on b.user_id = p.user_id and b.leave_type_id = p.leave_type_id
    order by u.name, t.name, u.id
    limit ${limit + 1}`;
  const truncated = rows.length > limit;
  return { period, claimed, catchUp, tooFarBehind, rows: rows.slice(0, limit), truncated };
}

/**
 * HR's early run (TASK-052, a showcase tool behind DEMO_TOOLS): next month's accrual, now —
 * through runMonthlyAccrual, so the month is claimed in the ledger in the same transaction as the
 * balances (AGENTS.md rule 5). A second run finds it claimed and changes nothing; the scheduled run
 * on the 1st then skips it. Nothing else writes balances.
 */
export async function runEarlyAccrual(
  { now = new Date() }: { now?: Date } = {},
  sql: postgres.Sql = getDb(),
): Promise<AccrualResult> {
  return runMonthlyAccrual({ at: new Date(`${nextAccrualPeriod(now)}T00:00:00Z`) }, sql);
}
