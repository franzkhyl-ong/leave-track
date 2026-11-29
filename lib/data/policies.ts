import type postgres from 'postgres';
import { getDb } from '@/lib/db/client';
import { type LeaveType, type PolicyRow, type Role } from '@/lib/types/domain';

/** The HR leave-policies table (TASK-015, #21). Server-only; callers check the role first. */

interface PolicyQueryRow {
  id: string;
  name: string;
  email: string;
  role: Role;
  managerName: string | null;
  accruals: Record<string, number> | null;
}

export interface PolicyTable {
  rows: PolicyRow[];
  leaveTypes: LeaveType[];
}

/**
 * One row per user with their monthly accrual per leave type. A type with no
 * `leave_policies` row is `null` — shown as "No policy assigned", never as 0 days.
 */
export async function getPolicyTable(sql: postgres.Sql = getDb()): Promise<PolicyTable> {
  const [leaveTypes, users] = await Promise.all([
    // The migration seeds fixed IDs in display order: Vacation, Sick, Unpaid (#23).
    sql<LeaveType[]>`
      select id, name, tracks_balance as "tracksBalance" from leave_types order by id`,
    sql<PolicyQueryRow[]>`
      select
        u.id,
        u.name,
        u.email,
        u.role,
        m.name as "managerName",
        (select jsonb_object_agg(p.leave_type_id, p.accrual_per_month::float8)
           from leave_policies p
          where p.user_id = u.id) as accruals
      from users u
      left join users m on m.id = u.manager_id
      where u.deactivated_at is null -- current staff only (TASK-020)
      order by u.name, u.id`,
  ]);

  return {
    leaveTypes,
    rows: users.map((user) => ({
      user: { id: user.id, name: user.name, email: user.email, role: user.role },
      managerName: user.managerName,
      accruals: Object.fromEntries(
        leaveTypes.map((type) => [type.id, user.accruals?.[type.id] ?? null]),
      ),
    })),
  };
}
