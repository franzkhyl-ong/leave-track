import { createHash, timingSafeEqual } from 'node:crypto';
import { type NextRequest } from 'next/server';
import { AppError } from '@/lib/api/errors';
import { getEnv } from '@/lib/env';
import { logger } from '@/lib/logger';

/**
 * The scheduled jobs' caller check (TASK-017, shared since TASK-031). The jobs are public to the
 * proxy (Vercel Cron has no session cookie): the caller proves itself with
 * `Authorization: Bearer $CRON_SECRET`, which Vercel Cron sends.
 * - No secret configured → 503 and nothing runs, in every environment (fail closed).
 * - A missing or wrong token → 401, logged without the token.
 */

const digest = (value: string) => createHash('sha256').update(value).digest();

/** `job` names the job in the 503 message and the log: "Accrual", "Prune". */
export function assertCronCaller(request: NextRequest, job: string): void {
  const secret = getEnv().CRON_SECRET;
  if (!secret) {
    throw new AppError('SERVICE_UNAVAILABLE', `${job} job is not configured`);
  }
  // Hashing first gives equal lengths, so the comparison is constant-time for any input.
  const given = request.headers.get('authorization') ?? '';
  if (!timingSafeEqual(digest(given), digest(`Bearer ${secret}`))) {
    logger.warn(
      { module: job.toLowerCase(), path: request.nextUrl.pathname, hasAuthorization: given !== '' },
      `${job} job: rejected caller`,
    );
    throw new AppError('UNAUTHORIZED', 'Authentication required');
  }
}
