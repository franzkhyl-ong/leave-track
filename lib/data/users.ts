import type postgres from 'postgres';
import { getDb } from '@/lib/db/client';
import { type User } from '@/lib/types/domain';

/** Directory reads for HR screens (TASK-015). Server-only; callers check the role first. */

/** `left`: no longer on the staff list (TASK-020) — still reportable, for 3-year retention. */
export type EmployeeOption = Pick<User, 'id' | 'name'> & { left: boolean };

/** Everyone, leavers included, by name — the audit report's employee filter. */
export async function listEmployees(sql: postgres.Sql = getDb()): Promise<EmployeeOption[]> {
  return sql<EmployeeOption[]>`
    select id, name, deactivated_at is not null as left from users order by name, id`;
}

/** How many people are on the staff list now (leavers excluded) — the Staff page's header. */
export async function countActiveStaff(sql: postgres.Sql = getDb()): Promise<number> {
  const [row] = await sql<[{ count: number }]>`
    select count(*)::int as count from users where deactivated_at is null`;
  return row.count;
}

/** One employee, or `null` when the ID matches nobody. */
export async function getEmployee(
  id: string,
  sql: postgres.Sql = getDb(),
): Promise<EmployeeOption | null> {
  const [row] = await sql<EmployeeOption[]>`
    select id, name, deactivated_at is not null as left from users where id = ${id}`;
  return row ?? null;
}
