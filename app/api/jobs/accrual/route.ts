import { createHash, timingSafeEqual } from 'node:crypto';
import { type NextRequest } from 'next/server';
import { AppError } from '@/lib/api/errors';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { runMonthlyAccrual } from '@/lib/data/accrual';
import { getEnv } from '@/lib/env';
import { logger } from '@/lib/logger';

/**
 * The monthly accrual job (TASK-017, US-07). Public to the proxy (no session cookie): the
 * caller proves itself with `Authorization: Bearer $CRON_SECRET`, which Vercel Cron sends.
 * - GET is what Vercel Cron sends (vercel.json: daily at 00:05 UTC; only the first successful
 *   run of a month accrues). POST is for an operator re-running it by hand.
 * - No secret configured → 503 and nothing runs, in every environment (fail closed).
 * - A month already accrued is a 200 with `accrued: false`, so the scheduler never retries it.
 */

const digest = (value: string) => createHash('sha256').update(value).digest();

function assertCronCaller(request: NextRequest): void {
  const secret = getEnv().CRON_SECRET;
  if (!secret) {
    throw new AppError('SERVICE_UNAVAILABLE', 'Accrual job is not configured');
  }
  // Hashing first gives equal lengths, so the comparison is constant-time for any input.
  const given = request.headers.get('authorization') ?? '';
  if (!timingSafeEqual(digest(given), digest(`Bearer ${secret}`))) {
    logger.warn(
      { module: 'accrual', path: request.nextUrl.pathname, hasAuthorization: given !== '' },
      'Accrual job: rejected caller',
    );
    throw new AppError('UNAUTHORIZED', 'Authentication required');
  }
}

const runAccrualJob = withErrorHandling(async (request) => {
  assertCronCaller(request);
  const result = await runMonthlyAccrual();
  return ok(result, { headers: { 'Cache-Control': 'no-store' } });
});

export const GET = runAccrualJob;
export const POST = runAccrualJob;
