import {
  auditLog,
  leavePolicies,
  leaveRequests,
  leaveTypes,
  MOCK_USER_BY_ROLE,
  users,
} from '@/lib/mock/fixtures';
import {
  type AuditEntryView,
  type LeaveType,
  type PolicyRow,
  type Role,
  type User,
} from '@/lib/types/domain';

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
