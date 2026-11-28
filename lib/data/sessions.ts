import { createHash, randomBytes } from 'node:crypto';
import type postgres from 'postgres';
import { SESSION_MAX_AGE_SECONDS } from '@/lib/auth/access';
import { getDb } from '@/lib/db/client';
import { type User } from '@/lib/types/domain';

/**
 * Sign-in sessions and attempt counts (TASK-019, ADR-LeaveTrack-E003). Server-only.
 * The cookie holds a random token; the database holds only its SHA-256, and every lookup
 * joins `users`, so the role is never older than the current request (backlog #33).
 */

export interface SessionRecord {
  sessionId: string;
  user: User;
}

export type AttemptKind = 'send' | 'verify';

/** 32 random bytes, base64url: always 43 characters from this alphabet. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const hashToken = (token: string) => createHash('sha256').update(token).digest();

/** Starts an 8-hour session for `userId` and returns the token for the cookie. */
export async function createSession(
  userId: string,
  sql: postgres.Sql = getDb(),
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const [row] = await sql<[{ expiresAt: Date }]>`
    insert into sessions (token_hash, user_id, expires_at)
    values (${hashToken(token)}, ${userId}, now() + make_interval(secs => ${SESSION_MAX_AGE_SECONDS}))
    returning expires_at as "expiresAt"`;
  return { token, expiresAt: row.expiresAt };
}

/** The signed-in user for `token`, or `null` when it is malformed, unknown, expired or revoked. */
export async function findSession(
  token: string | undefined,
  sql?: postgres.Sql,
): Promise<SessionRecord | null> {
  // Checked before touching the database: no cookie must never need one.
  if (!token || !TOKEN_PATTERN.test(token)) return null;
  const [row] = await (sql ?? getDb())<(User & { sessionId: string })[]>`
    select s.id as "sessionId", u.id, u.name, u.email, u.role, u.manager_id as "managerId"
    from sessions s
    join users u on u.id = s.user_id
    where s.token_hash = ${hashToken(token)}
      and s.revoked_at is null
      and s.expires_at > now()`;
  if (!row) return null;
  const { sessionId, ...user } = row;
  return { sessionId, user };
}

/** Ends the session for `token` (sign-out). Unknown or already-ended tokens are a no-op. */
export async function revokeSession(token: string | undefined, sql?: postgres.Sql) {
  if (!token || !TOKEN_PATTERN.test(token)) return;
  await (sql ?? getDb())`
    update sessions set revoked_at = now()
    where token_hash = ${hashToken(token)} and revoked_at is null`;
}

/** The user with this email (case-insensitive), or `null`. */
export async function findUserByEmail(
  email: string,
  sql: postgres.Sql = getDb(),
): Promise<User | null> {
  const [user] = await sql<User[]>`
    select id, name, email, role, manager_id as "managerId"
    from users where email = ${email.trim().toLowerCase()}`;
  return user ?? null;
}

/** Failed attempts of `kind` for `email` in the last `windowMinutes` (sends count all). */
export async function countRecentAttempts(
  email: string,
  kind: AttemptKind,
  windowMinutes: number,
  sql: postgres.Sql = getDb(),
): Promise<number> {
  const [row] = await sql<[{ count: number }]>`
    select count(*)::int as count from sign_in_attempts
    where email = ${email.trim().toLowerCase()}
      and kind = ${kind}
      and (kind = 'send' or not succeeded)
      and attempted_at > now() - make_interval(mins => ${windowMinutes})`;
  return row.count;
}

export async function recordAttempt(
  email: string,
  kind: AttemptKind,
  succeeded: boolean,
  sql: postgres.Sql = getDb(),
): Promise<void> {
  await sql`
    insert into sign_in_attempts (email, kind, succeeded)
    values (${email.trim().toLowerCase()}, ${kind}, ${succeeded})`;
}
