import { MOCK_USER_BY_ROLE, users } from '@/lib/mock/fixtures';
import { type Role, type User } from '@/lib/types/domain';

/**
 * ⚠ DAY 0 MOCK AUTH ONLY. Every page reads Postgres through `lib/data/` (TASK-011–015);
 * the only thing left here is the signed-in user behind each mock role. The fixtures
 * themselves stay: they generate `supabase/seed.sql` and feed the tests.
 * Day 1 replaces this with the real session (ADR-LeaveTrack-E001).
 */

const usersById = new Map(users.map((user) => [user.id, user]));

export function getMockUserForRole(role: Role): User {
  const user = usersById.get(MOCK_USER_BY_ROLE[role]);
  if (!user) throw new Error(`Mock user not found for role: ${role}`);
  return user;
}
