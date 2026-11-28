import { isRole } from '@/lib/auth/access';
import { type SessionRecord } from '@/lib/data/sessions';
import { MOCK_USER_BY_ROLE, users } from '@/lib/mock/fixtures';

/**
 * Unit tests stand in for `lib/data/sessions.findSession` with this: a session cookie whose
 * value is a role name is a session of that role's seeded user (Maya, Daniel, Priya); anything
 * else is no session. The real lookup is covered in tests/db/sessions.db.test.ts.
 */
export async function findSessionByRole(token: string | undefined): Promise<SessionRecord | null> {
  if (!isRole(token)) return null;
  const user = users.find((candidate) => candidate.id === MOCK_USER_BY_ROLE[token]);
  return user ? { sessionId: `session-${token}`, user } : null;
}
