import type postgres from 'postgres';
import { AppError } from '@/lib/api/errors';
import { getDb } from '@/lib/db/client';
import { type LeaveType, type PolicyChange, type PolicyRow, type Role } from '@/lib/types/domain';
import { type PolicyChangeInput } from '@/lib/validation/policies';

/**
 * Leave policies: the HR table (TASK-015, #21) and HR's edits to it (TASK-022). Server-only;
 * callers check the role first.
 */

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

/** Same rate to the cent (both `null` = both "no policy"). */
const sameRate = (a: number | null, b: number | null) =>
  a === null || b === null ? a === b : Math.round(a * 100) === Math.round(b * 100);

/**
 * Sets monthly accrual rates (TASK-022), all or nothing, in one transaction:
 * - edits run one at a time (an advisory lock — they're rare);
 * - only leave types that track a balance (US-08: Unpaid has no rate, AC3) and only current
 *   staff (AGENTS.md rule 7);
 * - each change carries the rate the editor showed (`expected`); if the stored rate differs,
 *   someone else changed it meanwhile → 409, nothing written;
 * - a change to the same rate is skipped; every real change writes a `policy_changes` row
 *   (who, when, old, new — AC2), never changed or deleted.
 * A new rate applies from the next monthly accrual; nothing is prorated or rewritten.
 */
export async function setPolicies(
  changes: PolicyChangeInput[],
  changedBy: string,
  sql: postgres.Sql = getDb(),
): Promise<{ changed: number }> {
  const key = (userId: string, leaveTypeId: string) => `${userId}/${leaveTypeId}`;
  if (new Set(changes.map((c) => key(c.userId, c.leaveTypeId))).size !== changes.length) {
    throw new AppError('VALIDATION_ERROR', 'The same rate appears twice in one change');
  }
  const userIds = [...new Set(changes.map((c) => c.userId))];
  const typeIds = [...new Set(changes.map((c) => c.leaveTypeId))];

  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended('leave-policies', 0))`;

    const types = await tx<{ id: string; name: string; tracksBalance: boolean }[]>`
      select id, name, tracks_balance as "tracksBalance" from leave_types
      where id = any(${tx.array(typeIds)}::uuid[])`;
    const typeById = new Map(types.map((type) => [type.id, type]));
    for (const typeId of typeIds) {
      const type = typeById.get(typeId);
      if (!type) throw new AppError('VALIDATION_ERROR', 'Choose a leave type from the list');
      if (!type.tracksBalance) {
        throw new AppError(
          'VALIDATION_ERROR',
          `${type.name} doesn’t track a balance, so it has no rate`,
        );
      }
    }

    const people = await tx<{ id: string; name: string }[]>`
      select id, name from users
      where id = any(${tx.array(userIds)}::uuid[]) and deactivated_at is null`;
    const nameById = new Map(people.map((person) => [person.id, person.name]));
    if (people.length !== userIds.length) {
      throw new AppError(
        'VALIDATION_ERROR',
        'Someone in this change isn’t on the staff list any more — reload',
      );
    }

    const stored = await tx<{ userId: string; leaveTypeId: string; rate: number }[]>`
      select user_id as "userId", leave_type_id as "leaveTypeId", accrual_per_month::float8 as rate
      from leave_policies where user_id = any(${tx.array(userIds)}::uuid[])`;
    const rateNow = new Map(stored.map((row) => [key(row.userId, row.leaveTypeId), row.rate]));

    const real: (PolicyChangeInput & { old: number | null })[] = [];
    for (const change of changes) {
      const old = rateNow.get(key(change.userId, change.leaveTypeId)) ?? null;
      if (!sameRate(old, change.expected)) {
        throw new AppError(
          'CONFLICT',
          `${nameById.get(change.userId)}’s ${typeById.get(change.leaveTypeId)!.name} rate changed since you opened it — reload to see it`,
        );
      }
      if (!sameRate(old, change.rate)) real.push({ ...change, old });
    }
    if (real.length === 0) return { changed: 0 };

    const columns = {
      users: tx.array(real.map((c) => c.userId)),
      types: tx.array(real.map((c) => c.leaveTypeId)),
      rates: tx.array(real.map((c) => c.rate)),
    };
    await tx`
      insert into leave_policies (user_id, leave_type_id, accrual_per_month)
      select * from unnest(${columns.users}::uuid[], ${columns.types}::uuid[], ${columns.rates}::numeric[])
      on conflict (user_id, leave_type_id) do update set accrual_per_month = excluded.accrual_per_month`;
    await tx`
      insert into policy_changes (user_id, leave_type_id, old_rate, new_rate, changed_by, source)
      select u, t, o, n, ${changedBy}, 'edit'
      from unnest(
        ${columns.users}::uuid[],
        ${columns.types}::uuid[],
        ${tx.array(real.map((c) => c.old))}::numeric[],
        ${columns.rates}::numeric[]) as v(u, t, o, n)`;
    return { changed: real.length };
  });
}

/** The latest rate changes, newest first — the policies page's "Recent changes" (AC2). */
export async function getPolicyChanges(
  limit = 50,
  sql: postgres.Sql = getDb(),
): Promise<PolicyChange[]> {
  const rows = await sql<
    {
      id: string;
      changedAt: Date;
      employeeId: string;
      employeeName: string;
      leaveTypeName: string;
      oldRate: number | null;
      newRate: number;
      changedById: string;
      changedByName: string;
      source: 'edit' | 'import';
    }[]
  >`
    select pc.id, pc.changed_at as "changedAt",
           e.id as "employeeId", e.name as "employeeName", lt.name as "leaveTypeName",
           pc.old_rate::float8 as "oldRate", pc.new_rate::float8 as "newRate",
           c.id as "changedById", c.name as "changedByName", pc.source
    from policy_changes pc
    join users e on e.id = pc.user_id
    join users c on c.id = pc.changed_by
    join leave_types lt on lt.id = pc.leave_type_id
    order by pc.changed_at desc, pc.id
    limit ${limit}`;
  return rows.map((row) => ({
    id: row.id,
    changedAt: row.changedAt.toISOString(),
    employee: { id: row.employeeId, name: row.employeeName },
    leaveTypeName: row.leaveTypeName,
    oldRate: row.oldRate,
    newRate: row.newRate,
    changedBy: { id: row.changedById, name: row.changedByName },
    source: row.source,
  }));
}
