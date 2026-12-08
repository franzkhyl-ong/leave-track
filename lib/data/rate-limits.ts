import type postgres from 'postgres';
import { AppError } from '@/lib/api/errors';
import { getDb } from '@/lib/db/client';
import { logger } from '@/lib/logger';
import { captureMessage } from '@/lib/monitoring/sentry';

/**
 * Per-user limits on the API writes (TASK-027, OWASP API4, the rate-limit half of backlog #17).
 * Counted in fixed windows in `api_rate_limits` with one atomic upsert — concurrent requests each
 * get their own count, however many arrive at once (no in-memory counters on serverless).
 * Generous on purpose: a person never gets near them; a script or a stuck client does.
 */

export const API_LIMITS = {
  /** Submitting leave requests: 20 an hour. */
  submit: { limit: 20, windowMinutes: 60 },
  /** Approving or rejecting: 120 per 10 minutes — enough for HR clearing a large queue. */
  decide: { limit: 120, windowMinutes: 10 },
  /** Cancelling your own pending requests (TASK-036): as many as you could submit. */
  cancel: { limit: 20, windowMinutes: 60 },
  /** HR's audit CSV export (TASK-037): it reads every matching audit row. */
  export: { limit: 10, windowMinutes: 60 },
  /** "Add to calendar" (TASK-044): a small read, limited so it can't be scripted. */
  calendar: { limit: 30, windowMinutes: 60 },
  /** Crediting CTO (TASK-046): a manager clearing a month of overtime at once is still well under. */
  cto_grant: { limit: 60, windowMinutes: 60 },
  /** HR's early "next month's accrual" (TASK-052, a showcase tool): it only succeeds once a month. */
  demo_accrual: { limit: 3, windowMinutes: 60 },
} as const;

export type ApiAction = keyof typeof API_LIMITS;

const log = logger.child({ module: 'rate-limit' });

/** Counts one request; over the limit → RATE_LIMITED (429) with when to try again. */
export async function claimApiRequest(
  userId: string,
  action: ApiAction,
  sql: postgres.Sql = getDb(),
): Promise<void> {
  const { limit, windowMinutes } = API_LIMITS[action];
  const [row] = await sql<[{ count: number; retryAfter: number }]>`
    insert into api_rate_limits (user_id, action, window_start, count)
    values (
      ${userId},
      ${action},
      date_bin(make_interval(mins => ${windowMinutes}), now(), timestamptz '2000-01-01 00:00:00+00'),
      1
    )
    on conflict (user_id, action, window_start)
      do update set count = api_rate_limits.count + 1
    returning
      count,
      extract(epoch from (window_start + make_interval(mins => ${windowMinutes}) - now()))::float8
        as "retryAfter"`;
  if (row.count <= limit) return;

  log.warn({ userId, action }, 'API rate limit reached');
  await captureMessage(`API rate limit reached: ${action}`, 'warning', { source: 'rate-limit' });
  const minutes = Math.max(1, Math.ceil(row.retryAfter / 60));
  throw new AppError(
    'RATE_LIMITED',
    `You’re doing that too often — try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
    { retryAfterSeconds: row.retryAfter },
  );
}
