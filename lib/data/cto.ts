import type postgres from 'postgres';
import { AppError } from '@/lib/api/errors';
import { getDb } from '@/lib/db/client';
import {
  type CtoCredit,
  type CtoGrantee,
  type CtoGrantOutcome,
  type CtoSummary,
  type ISODate,
  type Role,
} from '@/lib/types/domain';
import { allocateCto } from '@/lib/utils/cto';
import { todayISO } from '@/lib/utils/dates';
import { type CtoGrantInput } from '@/lib/validation/cto';

/**
 * Compensatory time off (TASK-045, EPIC-5): what someone has earned as credits and can still use.
 * CTO is never accrued and never in leave_balances (rule 5): its balance is worked out here from
 * cto_credits, for the signed-in user only (rule 1).
 *
 * Approved CTO leave is matched to credits by allocateCto (lib/utils/cto.ts): in date order, each
 * leave from credits earned before it and still valid on its last day, soonest-to-expire first —
 * the same rule TASK-048 uses to check spending. Pending CTO leave is shown separately and never
 * deducted (US-02 AC2), as for every type. `today` is Manila's, passed in so tests pin it.
 */

interface CreditRow {
  id: string;
  days: number;
  workedOn: string;
  expiresOn: string;
  reason: string;
  grantedById: string;
  grantedByName: string;
}

interface LeaveRow {
  id: string;
  startDate: string;
  endDate: string;
  days: number;
}

/** A person's CTO credits, soonest to expire first. */
export function selectCredits(sql: postgres.Sql | postgres.TransactionSql, userId: string) {
  return sql<CreditRow[]>`
    select
      c.id,
      c.days::float8 as days,
      c.worked_on::text as "workedOn",
      c.expires_on::text as "expiresOn",
      c.reason,
      g.id as "grantedById",
      g.name as "grantedByName"
    from cto_credits c
    join users g on g.id = c.granted_by
    where c.user_id = ${userId}
    order by c.expires_on, c.worked_on, c.id`;
}

/** A person's CTO leave in the given statuses, not deleted. */
export function selectCtoLeave(
  sql: postgres.Sql | postgres.TransactionSql,
  userId: string,
  statuses: readonly ('pending' | 'approved')[],
) {
  return sql<LeaveRow[]>`
    select r.id, r.start_date::text as "startDate", r.end_date::text as "endDate",
      r.days::float8 as days
    from leave_requests r
    join leave_types t on t.id = r.leave_type_id and t.credited
    where r.user_id = ${userId}
      and r.status in ${sql(statuses)}
      and not r.is_deleted
    order by r.start_date, r.id`;
}

export async function getCtoCredits(
  userId: string,
  sql: postgres.Sql = getDb(),
  { today = todayISO() }: { today?: ISODate } = {},
): Promise<CtoSummary> {
  const [rows, leave] = await Promise.all([
    selectCredits(sql, userId),
    selectCtoLeave(sql, userId, ['approved']),
  ]);
  const { remaining } = allocateCto(rows, leave);

  const credits: CtoCredit[] = rows.map((row) => {
    const left = remaining.get(row.id) ?? 0;
    return {
      id: row.id,
      days: row.days,
      remaining: left,
      workedOn: row.workedOn,
      expiresOn: row.expiresOn,
      reason: row.reason,
      grantedBy: { id: row.grantedById, name: row.grantedByName },
      // A credit counts through its last day (ISO dates compare as strings).
      status: left === 0 ? 'used' : row.expiresOn < today ? 'expired' : 'active',
    };
  });
  // Usable today: active, and earned already — a credit for a day still to come doesn't count
  // yet (code review; TASK-046 refuses future dates when granting).
  const active = credits.filter((credit) => credit.status === 'active' && credit.workedOn <= today);
  const first = active[0];
  return {
    available: active.reduce((sum, credit) => sum + credit.remaining, 0),
    credits,
    nextExpiry: first ? { days: first.remaining, expiresOn: first.expiresOn } : null,
  };
}

/**
 * A day CTO can be credited for (TASK-046, TASK-047): Manila's today or earlier, and recent enough
 * that its credit wouldn't already have expired — the generated expiry's own arithmetic.
 */
export async function assertCreditableDay(
  sql: postgres.Sql | postgres.TransactionSql,
  workedOn: ISODate,
  today: ISODate,
): Promise<void> {
  if (workedOn > today) {
    throw new AppError('VALIDATION_ERROR', 'The day worked can’t be in the future');
  }
  const [{ expired }] = await sql<[{ expired: boolean }]>`
    select (${workedOn}::date + interval '3 months')::date < ${today}::date as expired`;
  if (expired) {
    throw new AppError(
      'VALIDATION_ERROR',
      'That day was more than 3 months ago — its credit would already have expired',
    );
  }
}

/**
 * Earn before use (TASK-048): CTO leave must be covered by credits earned before it and still
 * valid on its last day, after the person's other CTO leave has taken its share (allocateCto, the
 * rule the balance shows). Locks the person's row first, so two submits or a submit and a decision
 * can't spend the same credit at once. `others` is which of their CTO leave already counts: approved
 * and pending at submit (pending reserves), approved only at approval. Returns the days of the
 * leave the credits cover; throws `failure` when they don't cover it all.
 */
export async function assertCtoCovers(
  tx: postgres.TransactionSql,
  userId: string,
  leave: { id: string; startDate: ISODate; endDate: ISODate; days: number },
  others: readonly ('pending' | 'approved')[],
  failure: (covered: number) => AppError,
): Promise<void> {
  await tx`select 1 from users where id = ${userId} for no key update`;
  const [credits, taken] = await Promise.all([
    selectCredits(tx, userId),
    selectCtoLeave(tx, userId, others),
  ]);
  // Credits go to leave in date order, so an earlier leave can take a credit a later one was
  // counting on. Compare what nothing covers across ALL of their CTO leave, with and without this
  // one: if adding it leaves any day uncovered — its own or another's — it doesn't fit (code review).
  const rest = taken.filter((row) => row.id !== leave.id);
  const totalUncovered = (leaves: typeof rest) =>
    [...allocateCto(credits, leaves).uncovered.values()].reduce((sum, days) => sum + days, 0);
  const added = totalUncovered([...rest, leave]) - totalUncovered(rest);
  if (added > 0) throw failure(Math.max(0, Math.round((leave.days - added) * 2) / 2));
}

/** The day already has a credit, or a live claim (TASK-047): one per person per day worked. */
export function isSameDayCtoConflict(error: unknown): boolean {
  const e = error as { code?: string; constraint_name?: string };
  return (
    e?.code === '23505' &&
    (e.constraint_name === 'cto_credits_user_day_idx' ||
      e.constraint_name === 'cto_claims_user_day_idx')
  );
}

export const SAME_DAY_MESSAGE =
  'That day already has CTO credited or claimed — one per person per day worked';

/** Who is granting — always built from the session, never from request input. */
export interface Granter {
  id: string;
  role: Role;
}

/**
 * The people `granter` may credit CTO to (TASK-046): the approval queues' scope (rule 1), current
 * staff only (rule 7) — a manager's direct reports, or for HR everyone with no manager except
 * themself. One SQL condition, used by the list and by the insert.
 */
function granteeScope(sql: postgres.Sql | postgres.TransactionSql, granter: Granter) {
  return granter.role === 'hr_admin'
    ? sql`u.manager_id is null and u.id <> ${granter.id} and u.deactivated_at is null`
    : sql`u.manager_id = ${granter.id} and u.deactivated_at is null`;
}

function assertGranter(granter: Granter) {
  if (granter.role === 'employee') {
    throw new AppError('FORBIDDEN', 'Only managers and HR can credit CTO');
  }
}

/** The people `granter` may credit, by name — for the grant dialog. */
export async function getCtoGrantees(
  granter: Granter,
  sql: postgres.Sql = getDb(),
): Promise<CtoGrantee[]> {
  assertGranter(granter);
  return sql<CtoGrantee[]>`
    select u.id, u.name from users u
    where ${granteeScope(sql, granter)}
    order by u.name, u.id`;
}

/**
 * Credits CTO to someone `granter` reviews (TASK-046). The day worked must be Manila's today or
 * earlier, and recent enough that its credit hasn't expired (3 months). Who may be credited is part
 * of the insert itself: anyone outside the scope — another team, a leaver, an unknown id, HR
 * themself — gets the same 403, and nothing is written. The credit row is the record (who, how
 * much, the day, why, by whom, when): append-only, never edited (rule 2).
 */
export async function grantCtoCredit(
  granter: Granter,
  input: CtoGrantInput,
  sql: postgres.Sql = getDb(),
  { today = todayISO() }: { today?: ISODate } = {},
): Promise<CtoGrantOutcome> {
  assertGranter(granter);
  await assertCreditableDay(sql, input.workedOn, today);

  const rows = await sql<
    { creditId: string; userId: string; name: string; workedOn: string; expiresOn: string }[]
  >`
    with target as (
      select u.id, u.name from users u
      where u.id = ${input.userId} and ${granteeScope(sql, granter)}
      -- Lock the person while crediting, so a reassignment or a leaver committing meanwhile waits
      -- and the scope is re-checked (code review; rule 1).
      for share of u
    ),
    credit as (
      insert into cto_credits (user_id, days, worked_on, reason, granted_by)
      select target.id, ${input.days}, ${input.workedOn}, ${input.reason}, ${granter.id}
      from target
      returning id, user_id, worked_on, expires_on
    )
    select credit.id as "creditId", credit.user_id as "userId", target.name,
      credit.worked_on::text as "workedOn", credit.expires_on::text as "expiresOn"
    from credit join target on target.id = credit.user_id`.catch((error: unknown) => {
    if (isSameDayCtoConflict(error)) throw new AppError('CONFLICT', SAME_DAY_MESSAGE);
    throw error;
  });
  const [row] = rows;
  if (!row) throw new AppError('FORBIDDEN', 'You can only credit CTO to people you review');
  return { ...row, days: input.days };
}
