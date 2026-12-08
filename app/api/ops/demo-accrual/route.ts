import { BODY_LIMITS, readJson } from '@/lib/api/body';
import { AppError } from '@/lib/api/errors';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { requireApiSession, type Session } from '@/lib/auth/session';
import {
  nextAccrualPeriod,
  previewAccrual,
  runEarlyAccrual,
  type AccrualPreview,
  type AccrualResult,
} from '@/lib/data/accrual';
import { claimApiRequest } from '@/lib/data/rate-limits';
import { demoToolsOn } from '@/lib/env';
import { logger } from '@/lib/logger';
import { bodyObject } from '@/lib/validation/strict';

/**
 * HR's early accrual (TASK-052) — a showcase tool, there only when DEMO_TOOLS=true.
 * GET  → what next month's accrual would add, written nowhere (AccrualPreview).
 * POST `{}` → runs it now, through the real job: the month is claimed in the ledger with the
 *        balances, so a second run changes nothing (`accrued: false`) and the scheduled run on
 *        the 1st skips it. No Sentry check-in: the monitor watches the daily schedule.
 * 404 when the tool is off (checked first; non-HR callers are refused earlier by /api/ops's HR-only
 * rule in the proxy) · 401 no session · 403 not HR ·
 * 400 body · 413 too big · 429 over 3 runs an hour (Retry-After) · 503 database down.
 */

const runSchema = bodyObject({});

async function requireHr(): Promise<Session> {
  if (!demoToolsOn()) throw new AppError('NOT_FOUND', 'Not found');
  const session = await requireApiSession();
  if (session.role !== 'hr_admin') {
    throw new AppError('FORBIDDEN', 'Only HR can run accrual early');
  }
  return session;
}

export const GET = withErrorHandling(async () => {
  await requireHr();
  return ok<AccrualPreview>(await previewAccrual(nextAccrualPeriod()), {
    headers: { 'Cache-Control': 'private, no-store' },
  });
});

export const POST = withErrorHandling(async (request) => {
  const session = await requireHr();
  // Before reading the body or doing any work: 429 over the limit (TASK-027).
  await claimApiRequest(session.user.id, 'demo_accrual');
  runSchema.parse(await readJson(request, BODY_LIMITS.small));

  const result = await runEarlyAccrual();
  logger.info(
    {
      userId: session.user.id,
      period: result.period,
      accrued: result.accrued,
      balancesUpdated: result.balancesUpdated,
      caughtUp: result.caughtUp,
    },
    'accrual.early_run',
  );
  return ok<AccrualResult>(result, { headers: { 'Cache-Control': 'private, no-store' } });
});
