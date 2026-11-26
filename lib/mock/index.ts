import {
  auditLog,
  LAST_ACCRUAL_AT,
  leaveBalances,
  leavePolicies,
  leaveRequests,
  leaveTypes,
  MOCK_USER_BY_ROLE,
  users,
} from '@/lib/mock/fixtures';
import {
  type AuditEntryView,
  type LeaveBalanceSummary,
  type LeaveRequest,
  type LeaveRequestView,
  type LeaveStatus,
  type LeaveType,
  type PolicyRow,
  type Role,
  type User,
} from '@/lib/types/domain';
import { countLeaveDays, rangesOverlap } from '@/lib/utils/dates';

/**
 * ⚠ DAY 0 MOCK SELECTORS — synchronous reads over local fixtures.
 * Each function's signature is the contract the Day 1 data layer implements
 * with real SQL. Scope rules (manager_id, is_deleted) are mirrored here so the
 * UI behaves as it will against Postgres — the real enforcement lives in SQL.
 */

const usersById = new Map(users.map((user) => [user.id, user]));
const leaveTypesById = new Map(leaveTypes.map((type) => [type.id, type]));

function requireUser(id: string): User {
  const user = usersById.get(id);
  if (!user) throw new Error(`Mock user not found: ${id}`);
  return user;
}

function requireLeaveType(id: string): LeaveType {
  const type = leaveTypesById.get(id);
  if (!type) throw new Error(`Mock leave type not found: ${id}`);
  return type;
}

function toView(request: LeaveRequest): LeaveRequestView {
  const requester = requireUser(request.userId);
  const decider = request.decidedBy ? requireUser(request.decidedBy) : null;
  return {
    ...request,
    requester: { id: requester.id, name: requester.name, email: requester.email },
    leaveType: requireLeaveType(request.leaveTypeId),
    days: countLeaveDays(request.startDate, request.endDate, request),
    decider: decider ? { id: decider.id, name: decider.name } : null,
  };
}

const newestFirst = (a: LeaveRequest, b: LeaveRequest) => b.createdAt.localeCompare(a.createdAt);
const activeRequests = () => leaveRequests.filter((request) => !request.isDeleted);

export function getMockUserForRole(role: Role): User {
  return requireUser(MOCK_USER_BY_ROLE[role]);
}

export function getLeaveTypes(): LeaveType[] {
  return leaveTypes;
}

export function getUsers(): User[] {
  return users;
}

export function getBalanceSummaries(userId: string): LeaveBalanceSummary[] {
  const pendingByType = new Map<string, number>();
  for (const request of activeRequests()) {
    if (request.userId !== userId || request.status !== 'pending') continue;
    const days = countLeaveDays(request.startDate, request.endDate, request);
    pendingByType.set(request.leaveTypeId, (pendingByType.get(request.leaveTypeId) ?? 0) + days);
  }

  return leaveTypes.map((leaveType) => {
    const balance = leaveBalances.find(
      (row) => row.userId === userId && row.leaveTypeId === leaveType.id,
    );
    return {
      leaveType,
      confirmed: leaveType.tracksBalance ? (balance?.balance ?? 0) : null,
      pending: pendingByType.get(leaveType.id) ?? 0,
      asOf: leaveType.tracksBalance ? (balance?.updatedAt ?? null) : null,
    };
  });
}

export function getMyRequests(userId: string, status?: LeaveStatus): LeaveRequestView[] {
  return activeRequests()
    .filter((request) => request.userId === userId && (!status || request.status === status))
    .sort(newestFirst)
    .map(toView);
}

/** Mirrors `WHERE u.manager_id = :managerId` — direct reports only (US-04). */
export function getTeamRequests(
  managerId: string,
  scope: 'pending' | 'decided',
): LeaveRequestView[] {
  const reportIds = new Set(
    users.filter((user) => user.managerId === managerId).map((user) => user.id),
  );
  return activeRequests()
    .filter((request) => reportIds.has(request.userId))
    .filter((request) =>
      scope === 'pending' ? request.status === 'pending' : request.status !== 'pending',
    )
    .sort(newestFirst)
    .map(toView);
}

export function getDirectReports(managerId: string): User[] {
  return users.filter((user) => user.managerId === managerId);
}

/** Approved team leave overlapping [from, to]. */
export function getTeamOnLeave(managerId: string, from: string, to: string): LeaveRequestView[] {
  const reportIds = new Set(getDirectReports(managerId).map((user) => user.id));
  return activeRequests()
    .filter((request) => reportIds.has(request.userId) && request.status === 'approved')
    .filter((request) => rangesOverlap(request.startDate, request.endDate, from, to))
    .map(toView);
}

export interface AuditQuery {
  userId?: string;
  from?: string;
  to?: string;
}

/** Soft-deleted requests are excluded from the report but never purged (US-05 AC2). */
export function getAuditEntries(query: AuditQuery = {}): AuditEntryView[] {
  const requestsById = new Map(activeRequests().map((request) => [request.id, request]));
  return auditLog
    .flatMap((entry): AuditEntryView[] => {
      const request = requestsById.get(entry.leaveRequestId);
      if (!request) return [];
      if (query.userId && request.userId !== query.userId) return [];
      const day = entry.occurredAt.slice(0, 10);
      if (query.from && day < query.from) return [];
      if (query.to && day > query.to) return [];
      const actor = requireUser(entry.actorId);
      const employee = requireUser(request.userId);
      return [
        {
          ...entry,
          actor: { id: actor.id, name: actor.name, role: actor.role },
          employee: { id: employee.id, name: employee.name },
          request: {
            startDate: request.startDate,
            endDate: request.endDate,
            status: request.status,
            leaveType: requireLeaveType(request.leaveTypeId),
          },
        },
      ];
    })
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
}

export function getPolicyRows(): PolicyRow[] {
  return users.map((user) => {
    const accruals: Record<string, number | null> = {};
    for (const leaveType of leaveTypes) {
      const policy = leavePolicies.find(
        (row) => row.userId === user.id && row.leaveTypeId === leaveType.id,
      );
      accruals[leaveType.id] = policy?.accrualPerMonth ?? null;
    }
    const manager = user.managerId ? usersById.get(user.managerId) : undefined;
    return {
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
      managerName: manager?.name ?? null,
      accruals,
    };
  });
}

export function getLastAccrualAt(): string {
  return LAST_ACCRUAL_AT;
}

export function getOrgStats() {
  const active = activeRequests();
  return {
    headcount: users.length,
    pending: active.filter((request) => request.status === 'pending').length,
    decidedThisMonth: active.filter(
      (request) => request.decidedAt?.startsWith(new Date().toISOString().slice(0, 7)) ?? false,
    ).length,
    auditEntries: auditLog.length,
  };
}
