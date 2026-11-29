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

/**
 * The signed-in user for `token`, or `null` when it is malformed, unknown, expired or revoked —
 * or when the user has left (TASK-020): a leaver's sessions stop working at once.
 */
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
      and u.deactivated_at is null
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

/** The current staff member with this email (case-insensitive), or `null` — leavers can't sign in. */
export async function findUserByEmail(
  email: string,
  sql: postgres.Sql = getDb(),
): Promise<User | null> {
  const [user] = await sql<User[]>`
    select id, name, email, role, manager_id as "managerId"
    from users where email = ${email.trim().toLowerCase()} and deactivated_at is null`;
  return user ?? null;
}

/**
 * Claims one sign-in attempt for `email`, atomically: a per-email advisory lock serialises
 * concurrent claims, so `limit` holds even when many requests arrive at once (code review,
 * TASK-019). Counted in the window: every code request ('send'); for 'verify', every attempt not
 * yet marked as succeeded — including ones still in flight. Over the limit → `null`, nothing
 * written. Otherwise the attempt is recorded (a 'verify' as failed until `markAttemptSucceeded`).
 */
export async function claimAttempt(
  email: string,
  kind: AttemptKind,
  { limit, windowMinutes }: { limit: number; windowMinutes: number },
  sql: postgres.Sql = getDb(),
): Promise<{ attemptId: string } | null> {
  const address = email.trim().toLowerCase();
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended(${`sign-in:${kind}:${address}`}, 0))`;
    const [{ count }] = await tx<[{ count: number }]>`
      select count(*)::int as count from sign_in_attempts
      where email = ${address}
        and kind = ${kind}
        and (kind = 'send' or not succeeded)
        and attempted_at > now() - make_interval(mins => ${windowMinutes})`;
    if (count >= limit) return null;
    const [row] = await tx<[{ id: string }]>`
      insert into sign_in_attempts (email, kind, succeeded)
      values (${address}, ${kind}, ${kind === 'send'})
      returning id`;
    return { attemptId: row.id };
  });
}

/** A code that checked out: it no longer counts toward the wrong-code limit. */
export async function markAttemptSucceeded(attemptId: string, sql: postgres.Sql = getDb()) {
  await sql`update sign_in_attempts set succeeded = true where id = ${attemptId}`;
}
