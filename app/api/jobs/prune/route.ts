import { assertCronCaller } from '@/lib/api/cron';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { pruneStaleRows } from '@/lib/data/prune';
import { logger } from '@/lib/logger';

/**
 * The daily prune job (TASK-031, backlog #43): deletes old sessions, sign-in attempts and API
 * rate-limit windows — never a decision record (`lib/data/prune.ts`). Protected like the accrual
 * job: public to the proxy, and the caller proves itself with `CRON_SECRET` (`lib/api/cron.ts`).
 * - GET is what Vercel Cron sends (vercel.json: daily at 18:00 UTC, 02:00 in Manila). POST is
 *   for an operator re-running it by hand; a second run finds nothing to delete.
 * - A failed run is reported to Sentry by `withErrorHandling` (an email on a new issue). It has
 *   no Sentry Cron monitor: the free plan has one, and accrual keeps it — a missed accrual changes
 *   balances, a missed prune changes nothing (the next run deletes what's due).
 *   Runbook: README "Prune: check and re-run".
 */

const log = logger.child({ module: 'prune' });

const runPruneJob = withErrorHandling(async (request) => {
  assertCronCaller(request, 'Prune');
  const result = await pruneStaleRows();
  log.info({ deleted: result }, 'Prune job: old rows deleted');
  return ok(result, { headers: { 'Cache-Control': 'no-store' } });
});

export const GET = runPruneJob;
export const POST = runPruneJob;
