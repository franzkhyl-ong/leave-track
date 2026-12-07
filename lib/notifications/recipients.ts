import type postgres from 'postgres';
import { getDb } from '@/lib/db/client';
import { type ISODate, type LeaveStatus } from '@/lib/types/domain';

/**
 * Who a notification goes to (TASK-025), resolved in SQL by the same rules as the queues
 * (AGENTS.md rule 1) — never in JS from a broader fetch:
 * - a new request → the requester's manager; with no manager, every HR admin except the
 *   requester (the HR queue: `manager_id is null and r.user_id <> me`);
 * - a decision → the requester.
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

export async function submittedNotice(
  requestId: string,
  sql: postgres.Sql = getDb(),
): Promise<SubmittedNotice | null> {
  const row = await facts(sql, requestId);
  if (!row || row.status !== 'pending') return null;
  const to = await sql<Recipient[]>`
    select a.id, a.name, a.email
    from users u
    join users a
      on (u.manager_id is not null and a.id = u.manager_id)
      or (u.manager_id is null and a.role = 'hr_admin' and a.id <> u.id)
    where u.id = ${row.requesterId}
      and a.deactivated_at is null
    order by a.name, a.id`;
  return { request: requestFacts(row), to };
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
