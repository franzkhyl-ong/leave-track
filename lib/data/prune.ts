import type postgres from 'postgres';
import { getDb } from '@/lib/db/client';

/**
 * Daily pruning (TASK-031, backlog #43). Server-only.
 *
 * Three tables grow with every sign-in and API write, and none of them is a decision record
 * (BR-04 doesn't apply — their migrations say so, and grant the app role DELETE for this). Every
 * table that is a record keeps its no-delete guards: the app role has no DELETE on it.
 *
 * Each cut-off is far past the last moment anything reads the row:
 * - sessions last 8 hours, and findSession refuses expired or revoked ones — kept 30 days so a
 *   recent sign-out or expiry can still be looked into;
 * - sign-in limits look back 15 minutes (SIGN_IN_LIMITS.windowMinutes);
 * - API rate-limit windows are at most an hour (API_LIMITS).
 *
 * One transaction, and safe to run twice: a second run finds nothing to delete. Only counts come
 * back — never a token hash, an email or a client key.
 */

export const PRUNE_RETENTION = {
  sessionDays: 30,
  signInAttemptHours: 24,
  rateLimitHours: 24,
} as const;

export interface PruneResult {
  /** Sessions expired or revoked more than 30 days ago. */
  sessions: number;
  /** Sign-in attempts older than a day. */
  signInAttempts: number;
  /** API rate-limit windows that started more than a day ago. */
  apiRateLimits: number;
}

export async function pruneStaleRows(sql: postgres.Sql = getDb()): Promise<PruneResult> {
  const { sessionDays, signInAttemptHours, rateLimitHours } = PRUNE_RETENTION;
  return sql.begin(async (tx) => {
    const sessions = await tx`
      delete from sessions
      where expires_at < now() - make_interval(days => ${sessionDays})
         or revoked_at < now() - make_interval(days => ${sessionDays})`;
    const signInAttempts = await tx`
      delete from sign_in_attempts
      where attempted_at < now() - make_interval(hours => ${signInAttemptHours})`;
    const apiRateLimits = await tx`
      delete from api_rate_limits
      where window_start < now() - make_interval(hours => ${rateLimitHours})`;
    return {
      sessions: sessions.count,
      signInAttempts: signInAttempts.count,
      apiRateLimits: apiRateLimits.count,
    };
  });
}
