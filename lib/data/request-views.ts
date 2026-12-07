import type postgres from 'postgres';
import { type LeaveRequestView, type LeaveStatus } from '@/lib/types/domain';
import { CURSOR_AT_FORMAT } from '@/lib/validation/pagination';

/**
 * The shared shape of a leave request as the UI shows it (LeaveRequestView): one SELECT
 * and one mapper, used by "my requests" and the approval queues. Callers add their own
 * WHERE clause — the scope (owner / manager / HR) always lives in that clause.
 */

export interface RequestViewRow {
  id: string;
  userId: string;
  leaveTypeId: string;
  leaveTypeName: string;
  tracksBalance: boolean;
  startDate: string;
  endDate: string;
  startHalfDay: boolean;
  endHalfDay: boolean;
  days: number;
  reason: string;
  status: LeaveStatus;
  decidedBy: string | null;
  deciderName: string | null;
  decidedAt: Date | null;
  decisionReason: string | null;
  cancelledAt: Date | null;
  createdAt: Date;
  /** `created_at` to the microsecond, for a page cursor (TASK-024). */
  createdAtExact: string;
  requesterName: string;
  requesterEmail: string;
  requesterLeft: boolean;
}

/** `select … from leave_requests r join users u (requester) …` — append a WHERE that scopes it. */
export function selectRequestViews(sql: postgres.Sql) {
  return sql`
    select
      r.id,
      r.user_id as "userId",
      r.leave_type_id as "leaveTypeId",
      lt.name as "leaveTypeName",
      lt.tracks_balance as "tracksBalance",
      r.start_date::text as "startDate",
      r.end_date::text as "endDate",
      r.start_half_day as "startHalfDay",
      r.end_half_day as "endHalfDay",
      r.days::float8 as days,
      r.reason,
      r.status,
      r.decided_by as "decidedBy",
      d.name as "deciderName",
      r.decided_at as "decidedAt",
      r.decision_reason as "decisionReason",
      r.cancelled_at as "cancelledAt",
      r.created_at as "createdAt",
      to_char(r.created_at at time zone 'UTC', ${CURSOR_AT_FORMAT}) as "createdAtExact",
      u.name as "requesterName",
      u.email as "requesterEmail",
      u.deactivated_at is not null as "requesterLeft"
    from leave_requests r
    join users u on u.id = r.user_id
    join leave_types lt on lt.id = r.leave_type_id
    left join users d on d.id = r.decided_by`;
}

export function toRequestView(row: RequestViewRow): LeaveRequestView {
  return {
    id: row.id,
    userId: row.userId,
    leaveTypeId: row.leaveTypeId,
    startDate: row.startDate,
    endDate: row.endDate,
    startHalfDay: row.startHalfDay,
    endHalfDay: row.endHalfDay,
    reason: row.reason,
    status: row.status,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt?.toISOString() ?? null,
    decisionReason: row.decisionReason,
    cancelledAt: row.cancelledAt?.toISOString() ?? null,
    // Every view query excludes soft-deleted rows.
    isDeleted: false,
    createdAt: row.createdAt.toISOString(),
    requester: {
      id: row.userId,
      name: row.requesterName,
      email: row.requesterEmail,
      left: row.requesterLeft,
    },
    leaveType: { id: row.leaveTypeId, name: row.leaveTypeName, tracksBalance: row.tracksBalance },
    days: row.days,
    decider: row.decidedBy && row.deciderName ? { id: row.decidedBy, name: row.deciderName } : null,
  };
}
