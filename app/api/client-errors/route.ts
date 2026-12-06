import { BODY_LIMITS, readJson } from '@/lib/api/body';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { logger } from '@/lib/logger';
import { captureBrowserError, scrub } from '@/lib/monitoring/sentry';
import { browserFamily } from '@/lib/monitoring/user-agent';
import { clientErrorSchema } from '@/lib/validation/client-error';

/**
 * POST /api/client-errors — a browser reports an error (TASK-032, backlog #52). Sent by
 * lib/monitoring/browser.ts; forwarded to Sentry through the server reporter, so it is scrubbed
 * and limited like any server error, and the DSN never reaches the browser.
 * - Anyone may report, signed in or not: the sign-in page's errors matter most. Same-origin only
 *   (cross-site → 403), JSON of at most 16 KB, strict fields with maximums (400 otherwise).
 * - 200 whether or not the report was sent on (duplicates and the rate limit drop it), so a
 *   caller learns nothing about the limits.
 * - Logged with the kind, type, path and browser (scrubbed: anyone can send anything) — never the
 *   message, which may quote anything.
 */

const log = logger.child({ module: 'client-errors' });

export const POST = withErrorHandling(async (request) => {
  const report = clientErrorSchema.parse(await readJson(request, BODY_LIMITS.small));
  const browser = browserFamily(request.headers.get('user-agent'));
  // Only the path, whatever was sent (AC3).
  const path = report.path.split(/[?#]/)[0] || '/';
  log.warn(
    { kind: report.kind, type: scrub(report.type, 100), path: scrub(path, 200), browser },
    'Browser error reported',
  );
  await captureBrowserError({ ...report, path, browser });
  return ok({}, { headers: { 'Cache-Control': 'no-store' } });
});
