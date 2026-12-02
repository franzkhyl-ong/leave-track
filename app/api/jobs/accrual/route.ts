import { createHash, timingSafeEqual } from 'node:crypto';
import { type NextRequest } from 'next/server';
import { AppError } from '@/lib/api/errors';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { runMonthlyAccrual, type AccrualResult } from '@/lib/data/accrual';
import { getEnv } from '@/lib/env';
import { logger } from '@/lib/logger';
import { captureMessage, checkIn } from '@/lib/monitoring/sentry';

/**
 * The monthly accrual job (TASK-017, US-07). Public to the proxy (no session cookie): the
 * caller proves itself with `Authorization: Bearer $CRON_SECRET`, which Vercel Cron sends.
 * - GET is what Vercel Cron sends (vercel.json: daily at 00:05 UTC; only the first successful
 *   run of a month accrues). POST is for an operator re-running it by hand.
 * - No secret configured → 503 and nothing runs, in every environment (fail closed).
 * - A month already accrued is a 200 with `accrued: false`, so the scheduler never retries it.
 * - Every run the caller check lets through checks in with the Sentry Cron monitor, `ok` or
 *   `error` (TASK-023 AC2). A failure alerts at once; no check-in by 01:05 UTC alerts too. A
 *   catch-up of missed months is reported as a warning. Runbook: README "Accrual: check and re-run".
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
  const started = Date.now();
  let result: AccrualResult;
  try {
    result = await runMonthlyAccrual();
  } catch (error) {
    await checkIn('error', Date.now() - started);
    throw error; // withErrorHandling logs and reports it, and answers 500
  }
  await checkIn('ok', Date.now() - started);
  if (result.caughtUp.length > 0) {
    await captureMessage(
      `Accrual caught up ${result.caughtUp.length} missed month(s): ${result.caughtUp.join(', ')}`,
      'warning',
      { source: 'accrual', path: request.nextUrl.pathname },
    );
  }
  return ok(result, { headers: { 'Cache-Control': 'no-store' } });
});

export const GET = runAccrualJob;
export const POST = runAccrualJob;
