import type postgres from 'postgres';
import { AppError } from '@/lib/api/errors';
import { assertCreditableDay, isSameDayCtoConflict, SAME_DAY_MESSAGE } from '@/lib/data/cto';
import { assertApprover, type ApproverIdentity } from '@/lib/data/team';
import { getDb } from '@/lib/db/client';
import {
  type CtoClaim,
  type CtoClaimOutcome,
  type CtoClaimStatus,
  type ISODate,
} from '@/lib/types/domain';
import { todayISO } from '@/lib/utils/dates';
import { type CtoClaimInput } from '@/lib/validation/cto';
import { type DecisionInput } from '@/lib/validation/decision';

/**
 * CTO claims (TASK-047, EPIC-5): an employee claims CTO for a day they worked extra, and the same
 * reviewer as their leave decides it — their manager, or HR for people with no manager, never
 * their own (the approval queues' scope, in SQL: rule 1). Approving creates exactly one credit in
 * the same transaction. Decisions are final; only the claimant cancels; nothing is deleted (rule 2;
 * the guard_cto_claim trigger is the database backstop).
 */

interface ClaimRow {
  id: string;
  days: number;
  workedOn: string;
  reason: string;
  status: CtoClaimStatus;
  decidedAt: Date | null;
  decisionReason: string | null;
  createdAt: Date;
  claimantId: string;
  claimantName: string;
  claimantLeft: boolean;
  deciderId: string | null;
  deciderName: string | null;
}

function selectClaims(sql: postgres.Sql | postgres.TransactionSql) {
  return sql`
    select
      c.id,
      c.days::float8 as days,
      c.worked_on::text as "workedOn",
      c.reason,
      c.status,
      c.decided_at as "decidedAt",
      c.decision_reason as "decisionReason",
      c.created_at as "createdAt",
      u.id as "claimantId",
      u.name as "claimantName",
      u.deactivated_at is not null as "claimantLeft",
      d.id as "deciderId",
      d.name as "deciderName"
    from cto_claims c
    join users u on u.id = c.user_id
    left join users d on d.id = c.decided_by`;
}

/**
 * Whose claims this approver decides: the leave queue's rule (lib/data/team.ts pendingScope),
 * written against the claimant `u` — a manager's direct reports, or for HR everyone with no
 * manager except themself. Leavers' pending claims stay in the queue (rule 7), as their leave does.
 */
function claimScope(sql: postgres.Sql | postgres.TransactionSql, approver: ApproverIdentity) {
  return approver.role === 'hr_admin'
    ? sql`u.manager_id is null and u.id <> ${approver.id}`
    : sql`u.manager_id = ${approver.id}`;
}

const toClaim = (row: ClaimRow): CtoClaim => ({
  id: row.id,
  days: row.days,
  workedOn: row.workedOn,
  reason: row.reason,
  status: row.status,
  decidedAt: row.decidedAt?.toISOString() ?? null,
  decisionReason: row.decisionReason,
  createdAt: row.createdAt.toISOString(),
  claimant: { id: row.claimantId, name: row.claimantName, left: row.claimantLeft },
  decider: row.deciderId && row.deciderName ? { id: row.deciderId, name: row.deciderName } : null,
});

/** Claims a day of extra work (TASK-047). Who claims is the session user — never the body. */
export async function submitCtoClaim(
  userId: string,
  input: CtoClaimInput,
  sql: postgres.Sql = getDb(),
  { today = todayISO() }: { today?: ISODate } = {},
): Promise<CtoClaim> {
  await assertCreditableDay(sql, input.workedOn, today);
  // Insert, then read back: a statement can't see rows its own WITH … INSERT added.
  // A day already credited can't be claimed again (one credit per person per day worked).
  const [credited] = await sql`
    select 1 from cto_credits where user_id = ${userId} and worked_on = ${input.workedOn}`;
  if (credited) throw new AppError('CONFLICT', SAME_DAY_MESSAGE);
  const [inserted] = await sql<{ id: string }[]>`
    insert into cto_claims (user_id, days, worked_on, reason)
    select u.id, ${input.days}, ${input.workedOn}, ${input.reason}
    from users u where u.id = ${userId} and u.deactivated_at is null
    returning id`.catch((error: unknown) => {
    if (isSameDayCtoConflict(error)) throw new AppError('CONFLICT', SAME_DAY_MESSAGE);
    throw error;
  });
  if (!inserted) {
    throw new AppError('FORBIDDEN', 'Your account isn’t set up in LeaveTrack yet. Contact HR.');
  }
  const [row] = await sql<ClaimRow[]>`
    ${selectClaims(sql)}
    where c.id = ${inserted.id}`;
  return toClaim(row!);
}

/** Your own claims, newest first (a person's claims are few: no paging). */
export async function getMyCtoClaims(
  userId: string,
  sql: postgres.Sql = getDb(),
): Promise<CtoClaim[]> {
  const rows = await sql<ClaimRow[]>`
    ${selectClaims(sql)}
    where c.user_id = ${userId}
    order by c.created_at desc, c.id desc`;
  return rows.map(toClaim);
}

/** Withdraws your own pending claim. Someone else's or unknown → 403; decided → 409. */
export async function cancelCtoClaim(
  userId: string,
  claimId: string,
  sql: postgres.Sql = getDb(),
): Promise<CtoClaimOutcome> {
  return sql.begin(async (tx) => {
    const [claim] = await tx<{ status: CtoClaimStatus }[]>`
      select status from cto_claims
      where id = ${claimId} and user_id = ${userId}
      for no key update`;
    if (!claim) throw new AppError('FORBIDDEN', 'You can’t cancel this claim');
    if (claim.status === 'cancelled') return { claimId, status: 'cancelled', creditId: null };
    if (claim.status !== 'pending') {
      throw new AppError('CONFLICT', `This claim was already ${claim.status}`);
    }
    await tx`
      update cto_claims set status = 'cancelled', cancelled_at = now() where id = ${claimId}`;
    return { claimId, status: 'cancelled', creditId: null };
  });
}

/** The pending claims this approver decides — the leave queue's own scope. */
export async function getPendingCtoClaims(
  approver: ApproverIdentity,
  sql: postgres.Sql = getDb(),
): Promise<CtoClaim[]> {
  assertApprover(approver);
  const rows = await sql<ClaimRow[]>`
    ${selectClaims(sql)}
    where c.status = 'pending' and ${claimScope(sql, approver)}
    order by c.created_at desc, c.id desc`;
  return rows.map(toClaim);
}

/** The nav badge's share: pending claims in this approver's scope. */
export async function countPendingCtoClaims(
  approver: ApproverIdentity,
  sql: postgres.Sql = getDb(),
): Promise<number> {
  assertApprover(approver);
  const [row] = await sql<[{ count: number }]>`
    select count(*)::int as count
    from cto_claims c join users u on u.id = c.user_id
    where c.status = 'pending' and ${claimScope(sql, approver)}`;
  return row.count;
}

/**
 * Approves or rejects a claim (TASK-047). The claim is locked through the approver's scope — no row
 * means not theirs, whatever the reason (403); a decided one is 409. Approving re-checks that the
 * day's credit wouldn't already have expired, then writes the decision and exactly one credit
 * (granted by the decider, linked to the claim) in one transaction.
 */
export async function decideCtoClaim(
  approver: ApproverIdentity,
  claimId: string,
  decision: DecisionInput,
  sql: postgres.Sql = getDb(),
  { today = todayISO() }: { today?: ISODate } = {},
): Promise<CtoClaimOutcome> {
  assertApprover(approver);
  return sql.begin(async (tx) => {
    const [claim] = await tx<
      {
        id: string;
        userId: string;
        days: number;
        workedOn: string;
        reason: string;
        status: CtoClaimStatus;
      }[]
    >`
      select c.id, c.user_id as "userId", c.days::float8 as days, c.worked_on::text as "workedOn",
        c.reason, c.status
      from cto_claims c
      join users u on u.id = c.user_id
      where c.id = ${claimId} and ${claimScope(tx, approver)}
      for no key update of c`;
    if (!claim) throw new AppError('FORBIDDEN', 'You can’t decide this claim');
    if (claim.status !== 'pending') {
      throw new AppError('CONFLICT', `This claim was already ${claim.status}`);
    }
    if (decision.decision === 'reject') {
      await tx`
        update cto_claims
        set status = 'rejected', decided_by = ${approver.id}, decided_at = now(),
            decision_reason = ${decision.reason}
        where id = ${claim.id}`;
      return { claimId: claim.id, status: 'rejected', creditId: null };
    }
    // Waited too long: its credit would already have expired. 409, so the approver rejects it.
    await assertCreditableDay(tx, claim.workedOn, today).catch((error: unknown) => {
      if (error instanceof AppError && error.code === 'VALIDATION_ERROR') {
        throw new AppError(
          'CONFLICT',
          'This claim’s day is now more than 3 months ago, so its credit would already have expired — reject it instead',
        );
      }
      throw error;
    });
    await tx`
      update cto_claims
      set status = 'approved', decided_by = ${approver.id}, decided_at = now()
      where id = ${claim.id}`;
    const [credit] = await tx<[{ id: string }]>`
      insert into cto_credits (user_id, days, worked_on, reason, granted_by, claim_id)
      values (${claim.userId}, ${claim.days}, ${claim.workedOn}, ${claim.reason}, ${approver.id},
              ${claim.id})
      returning id`.catch((error: unknown) => {
      // The day was granted meanwhile: approving would credit the same work twice.
      if (isSameDayCtoConflict(error)) throw new AppError('CONFLICT', SAME_DAY_MESSAGE);
      throw error;
    });
    return { claimId: claim.id, status: 'approved', creditId: credit.id };
  });
}
