import type postgres from 'postgres';
import { getDb } from '@/lib/db/client';
import { type ISODate, type LeaveStatus } from '@/lib/types/domain';

/**
 * Who a notification goes to (TASK-025), resolved in SQL by the same rules as the queues
 * (AGENTS.md rule 1) — never in JS from a broader fetch:
 * - a new request → the requester's manager; with no manager, every HR admin except the
 *   requester (the HR queue: `manager_id is null and r.user_id <> me`);
 * - a decision → the requester.
 * CTO (TASK-049) follows the same rules: a claim → its reviewer, a claim's decision → the claimant,
 * a credit granted directly → the person credited (a claim's credit is told by its decision).
 * Leavers are never emailed (rule 7: `deactivated_at is null`). Soft-deleted requests send nothing.
 */

export interface Recipient {
  id: string;
  name: string;
  email: string;
}

/** What both emails say about the request. */
export interface RequestFacts {
  requesterName: string;
  leaveType: string;
  startDate: ISODate;
  endDate: ISODate;
  days: number;
  reason: string;
}

export interface SubmittedNotice {
  request: RequestFacts;
  /** The manager, or the HR admins (several). Empty when nobody active can review it. */
  to: Recipient[];
}

export interface DecidedNotice {
  request: RequestFacts;
  /** Only a decision is emailed — never a cancellation (TASK-036). */
  status: 'approved' | 'rejected';
  deciderName: string;
  decisionReason: string | null;
  to: Recipient;
}

interface FactsRow extends RequestFacts {
  requesterId: string;
  requesterEmail: string;
  requesterActive: boolean;
  status: LeaveStatus;
  deciderName: string | null;
  decisionReason: string | null;
}

async function facts(sql: postgres.Sql, requestId: string): Promise<FactsRow | null> {
  const [row] = await sql<FactsRow[]>`
    select
      u.id as "requesterId",
      u.name as "requesterName",
      u.email as "requesterEmail",
      u.deactivated_at is null as "requesterActive",
      lt.name as "leaveType",
      r.start_date::text as "startDate",
      r.end_date::text as "endDate",
      r.days::float8 as days,
      r.reason,
      r.status,
      d.name as "deciderName",
      r.decision_reason as "decisionReason"
    from leave_requests r
    join users u on u.id = r.user_id
    join leave_types lt on lt.id = r.leave_type_id
    left join users d on d.id = r.decided_by
    where r.id = ${requestId} and not r.is_deleted`;
  return row ?? null;
}

function requestFacts(row: FactsRow): RequestFacts {
  return {
    requesterName: row.requesterName,
    leaveType: row.leaveType,
    startDate: row.startDate,
    endDate: row.endDate,
    days: row.days,
    reason: row.reason,
  };
}

/** Who reviews this person's requests and claims: their manager, or with none every other HR admin. */
function reviewersOf(sql: postgres.Sql, userId: string) {
  return sql<Recipient[]>`
    select a.id, a.name, a.email
    from users u
    join users a
      on (u.manager_id is not null and a.id = u.manager_id)
      or (u.manager_id is null and a.role = 'hr_admin' and a.id <> u.id)
    where u.id = ${userId}
      and a.deactivated_at is null
    order by a.name, a.id`;
}

export async function submittedNotice(
  requestId: string,
  sql: postgres.Sql = getDb(),
): Promise<SubmittedNotice | null> {
  const row = await facts(sql, requestId);
  if (!row || row.status !== 'pending') return null;
  return { request: requestFacts(row), to: await reviewersOf(sql, row.requesterId) };
}

export async function decidedNotice(
  requestId: string,
  sql: postgres.Sql = getDb(),
): Promise<DecidedNotice | null> {
  const row = await facts(sql, requestId);
  if (!row || !row.requesterActive || !row.deciderName) return null;
  if (row.status !== 'approved' && row.status !== 'rejected') return null; // pending, cancelled
  return {
    request: requestFacts(row),
    status: row.status,
    deciderName: row.deciderName,
    decisionReason: row.decisionReason,
    to: { id: row.requesterId, name: row.requesterName, email: row.requesterEmail },
  };
}

/** What the CTO emails say about a day of extra work (TASK-049). */
export interface CtoFacts {
  name: string;
  days: number;
  workedOn: ISODate;
  reason: string;
}

export interface CtoClaimSubmittedNotice {
  claim: CtoFacts;
  /** The manager, or the HR admins. Empty when nobody active can review it. */
  to: Recipient[];
}

export interface CtoClaimDecidedNotice {
  claim: CtoFacts;
  status: 'approved' | 'rejected';
  deciderName: string;
  decisionReason: string | null;
  /** The credit's last usable day, from the database; null when rejected. */
  expiresOn: ISODate | null;
  to: Recipient;
}

export interface CtoCreditedNotice {
  credit: CtoFacts;
  grantedByName: string;
  expiresOn: ISODate;
  to: Recipient;
}

interface ClaimFactsRow extends CtoFacts {
  claimantId: string;
  claimantEmail: string;
  claimantActive: boolean;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  deciderName: string | null;
  decisionReason: string | null;
  expiresOn: ISODate | null;
}

async function claimFacts(sql: postgres.Sql, claimId: string): Promise<ClaimFactsRow | null> {
  const [row] = await sql<ClaimFactsRow[]>`
    select
      u.id as "claimantId",
      u.name,
      u.email as "claimantEmail",
      u.deactivated_at is null as "claimantActive",
      c.days::float8 as days,
      c.worked_on::text as "workedOn",
      c.reason,
      c.status,
      d.name as "deciderName",
      c.decision_reason as "decisionReason",
      cr.expires_on::text as "expiresOn"
    from cto_claims c
    join users u on u.id = c.user_id
    left join users d on d.id = c.decided_by
    left join cto_credits cr on cr.claim_id = c.id
    where c.id = ${claimId}`;
  return row ?? null;
}

const ctoFacts = (row: CtoFacts): CtoFacts => ({
  name: row.name,
  days: row.days,
  workedOn: row.workedOn,
  reason: row.reason,
});

/** A new CTO claim: its reviewer — only while it is still pending. */
export async function ctoClaimSubmittedNotice(
  claimId: string,
  sql: postgres.Sql = getDb(),
): Promise<CtoClaimSubmittedNotice | null> {
  const row = await claimFacts(sql, claimId);
  if (!row || row.status !== 'pending') return null;
  return { claim: ctoFacts(row), to: await reviewersOf(sql, row.claimantId) };
}

/** A decided CTO claim: the claimant (never a leaver); an approval carries its credit's use-by day. */
export async function ctoClaimDecidedNotice(
  claimId: string,
  sql: postgres.Sql = getDb(),
): Promise<CtoClaimDecidedNotice | null> {
  const row = await claimFacts(sql, claimId);
  if (!row || !row.claimantActive || !row.deciderName) return null;
  if (row.status !== 'approved' && row.status !== 'rejected') return null; // pending, cancelled
  return {
    claim: ctoFacts(row),
    status: row.status,
    deciderName: row.deciderName,
    decisionReason: row.decisionReason,
    expiresOn: row.status === 'approved' ? row.expiresOn : null,
    to: { id: row.claimantId, name: row.name, email: row.claimantEmail },
  };
}

/** CTO credited directly by a manager or HR: the person credited (never a leaver). */
export async function ctoCreditedNotice(
  creditId: string,
  sql: postgres.Sql = getDb(),
): Promise<CtoCreditedNotice | null> {
  const [row] = await sql<
    (CtoFacts & { userId: string; email: string; grantedByName: string; expiresOn: ISODate })[]
  >`
    select
      u.id as "userId",
      u.name,
      u.email,
      cr.days::float8 as days,
      cr.worked_on::text as "workedOn",
      cr.reason,
      g.name as "grantedByName",
      cr.expires_on::text as "expiresOn"
    from cto_credits cr
    join users u on u.id = cr.user_id
    join users g on g.id = cr.granted_by
    where cr.id = ${creditId}
      and cr.claim_id is null
      and u.deactivated_at is null`;
  if (!row) return null;
  return {
    credit: ctoFacts(row),
    grantedByName: row.grantedByName,
    expiresOn: row.expiresOn,
    to: { id: row.userId, name: row.name, email: row.email },
  };
}
