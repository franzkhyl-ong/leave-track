import type postgres from 'postgres';
import { getDb } from '@/lib/db/client';
import { type User } from '@/lib/types/domain';

/** Directory reads for HR screens (TASK-015). Server-only; callers check the role first. */

export type EmployeeOption = Pick<User, 'id' | 'name'>;

/** Everyone, by name — the audit report's employee filter. */
export async function listEmployees(sql: postgres.Sql = getDb()): Promise<EmployeeOption[]> {
  return sql<EmployeeOption[]>`select id, name from users order by name, id`;
}

/** One employee, or `null` when the ID matches nobody. */
export async function getEmployee(
  id: string,
  sql: postgres.Sql = getDb(),
): Promise<EmployeeOption | null> {
  const [row] = await sql<EmployeeOption[]>`select id, name from users where id = ${id}`;
  return row ?? null;
}
