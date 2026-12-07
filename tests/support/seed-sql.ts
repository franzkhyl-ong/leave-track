import {
  accrualRuns,
  auditLog,
  ctoCredits,
  leaveBalances,
  leavePolicies,
  leaveRequests,
  users,
} from '@/lib/mock/fixtures';

/**
 * Builds supabase/seed.sql from lib/mock/fixtures.ts so the mock UI and a seeded
 * database always show identical data. tests/seed-sync.test.ts fails on drift;
 * `npm run db:seed:generate` rewrites the file.
 */

type SqlValue = string | number | boolean | null | undefined;

const literal = (value: SqlValue): string => {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return `'${value.replace(/'/g, "''")}'`;
};

const rows = (values: SqlValue[][]): string =>
  values.map((row) => `  (${row.map(literal).join(', ')})`).join(',\n');

export function buildSeedSql(): string {
  // Managers (no manager_id) first so self-referencing FKs resolve in insert order.
  const orderedUsers = [...users].sort(
    (a, b) => Number(a.managerId !== null) - Number(b.managerId !== null),
  );

  return `-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — local/dev seed data. Idempotent: safe to run repeatedly.
-- GENERATED from lib/mock/fixtures.ts — do not edit by hand.
-- Regenerate with: npm run db:seed:generate  (drift fails tests/seed-sync.test.ts)
-- Leave types are seeded by the initial migration. Apply with: npm run db:reset
-- NEVER run against production.
-- ═════════════════════════════════════════════════════════════════════════════

insert into public.users (id, name, email, role, manager_id) values
${rows(orderedUsers.map((u) => [u.id, u.name, u.email, u.role, u.managerId]))}
on conflict (id) do nothing;

insert into public.leave_policies (id, user_id, leave_type_id, accrual_per_month) values
${rows(leavePolicies.map((p) => [p.id, p.userId, p.leaveTypeId, p.accrualPerMonth]))}
on conflict (id) do nothing;

insert into public.leave_balances (id, user_id, leave_type_id, balance, updated_at) values
${rows(leaveBalances.map((b) => [b.id, b.userId, b.leaveTypeId, b.balance, b.updatedAt]))}
on conflict (id) do nothing;

insert into public.accrual_runs (period, ran_at, balances_updated) values
${rows(accrualRuns.map((r) => [r.period, r.ranAt, r.balancesUpdated]))}
on conflict (period) do nothing;

insert into public.leave_requests
  (id, user_id, leave_type_id, start_date, end_date, start_half_day, end_half_day, reason, status, decided_by, decided_at, decision_reason, cancelled_by, cancelled_at, is_deleted, created_at)
values
${rows(
  leaveRequests.map((r) => [
    r.id,
    r.userId,
    r.leaveTypeId,
    r.startDate,
    r.endDate,
    r.startHalfDay,
    r.endHalfDay,
    r.reason,
    r.status,
    r.decidedBy,
    r.decidedAt,
    r.decisionReason,
    // Only the requester cancels (guard_decision), so the fixture needs no field for it.
    r.status === 'cancelled' ? r.userId : null,
    r.cancelledAt,
    r.isDeleted,
    r.createdAt,
  ]),
)}
on conflict (id) do nothing;

insert into public.audit_log (id, leave_request_id, actor_id, action, occurred_at) values
${rows(auditLog.map((a) => [a.id, a.leaveRequestId, a.actorId, a.action, a.occurredAt]))}
on conflict (id) do nothing;

insert into public.cto_credits (id, user_id, days, worked_on, reason, granted_by, created_at) values
${rows(ctoCredits.map((c) => [c.id, c.userId, c.days, c.workedOn, c.reason, c.grantedBy, c.createdAt]))}
on conflict (id) do nothing;
`;
}
