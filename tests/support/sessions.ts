import { createHash, randomBytes } from 'node:crypto';
import type postgres from 'postgres';

/**
 * Creates a real sign-in session straight in a test database and returns the cookie value
 * (ADR-LeaveTrack-E003, decision 4). Self-contained on purpose — Playwright loads this file
 * without the app's path aliases. It mirrors lib/data/sessions.createSession; the DB tests
 * check the two agree (a token made here is found by findSession).
 */
export async function mintSession(sql: postgres.Sql, userId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest();
  await sql`
    insert into sessions (token_hash, user_id, expires_at)
    values (${hash}, ${userId}, now() + interval '8 hours')`;
  return token;
}
