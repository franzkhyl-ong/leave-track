import { AppError } from '@/lib/api/errors';
import { withErrorHandling } from '@/lib/api/handler';
import { requireApiSession } from '@/lib/auth/session';
import { ctoAuditInBatches } from '@/lib/data/cto-audit';
import { claimApiRequest } from '@/lib/data/rate-limits';
import { CTO_CSV_HEADER, ctoCsvFilename, ctoCsvRow } from '@/lib/export/cto-csv';
import { CSV_BOM } from '@/lib/export/csv';
import { logger } from '@/lib/logger';
import { captureError } from '@/lib/monitoring/sentry';
import { type CtoAuditEntry } from '@/lib/types/domain';
import { todayISO } from '@/lib/utils/dates';
import { auditQuerySchema } from '@/lib/validation/audit';

const PATH = '/api/audit/cto-export';

/** An empty field (`?userId=`) means "no filter", as on the page. */
const param = (search: URLSearchParams, name: string) => search.get(name) || undefined;

/**
 * GET /api/audit/cto-export[?userId=…][&from=YYYY-MM-DD][&to=YYYY-MM-DD] — HR's CTO record as a CSV
 * file (TASK-048): every credit (granted, or from an approved claim) and every rejected claim, with
 * the CTO page's filters, read a batch at a time and streamed — the audit export's own shape
 * (TASK-037). HR only; it shares the export limit (10 an hour). 200 → text/csv attachment ·
 * 400 bad filters · 401 · 403 not HR · 429 · 503 database down.
 */
export const GET = withErrorHandling(async (request) => {
  const session = await requireApiSession();
  if (session.role !== 'hr_admin') {
    throw new AppError('FORBIDDEN', 'Only HR can export the CTO record');
  }
  // Filters first: a mistyped link is a 400 that doesn't spend one of the 10 exports an hour.
  const search = request.nextUrl.searchParams;
  const query = auditQuerySchema.parse({
    userId: param(search, 'userId'),
    from: param(search, 'from'),
    to: param(search, 'to'),
  });
  await claimApiRequest(session.user.id, 'export');

  // The first batch is read before the response starts, so a database that is down (or any
  // failure) there is still a proper envelope — a 503 with Retry-After — never a 200 with an empty
  // file (code review).
  const batches = ctoAuditInBatches(query);
  const first = await batches.next();

  const encoder = new TextEncoder();
  let rows = 0;
  let cancelled = false;
  const finish = () =>
    // Who and how much — never names or email addresses (they're in the file, not the log).
    logger.info(
      {
        userId: session.user.id,
        rows,
        employeeFilter: Boolean(query.userId),
        from: query.from ?? null,
        to: query.to ?? null,
      },
      'cto.exported',
    );
  const encodeBatch = (batch: CtoAuditEntry[]) => {
    rows += batch.length;
    return encoder.encode(batch.map(ctoCsvRow).join(''));
  };

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(CSV_BOM + CTO_CSV_HEADER));
      if (first.done) {
        finish();
        controller.close();
      } else {
        controller.enqueue(encodeBatch(first.value));
      }
    },
    async pull(controller) {
      try {
        const next = await batches.next();
        // The browser gave up (tab closed, download cancelled) while this batch was read:
        // nothing went wrong, so nothing is reported.
        if (cancelled) return;
        if (next.done) {
          finish();
          controller.close();
          return;
        }
        controller.enqueue(encodeBatch(next.value));
      } catch (error) {
        if (cancelled) return;
        logger.error({ err: error, path: PATH, rows }, 'CTO export failed mid-file');
        await captureError(error, { source: 'route', path: PATH, method: 'GET' });
        controller.error(error);
      }
    },
    cancel() {
      cancelled = true;
      logger.info({ userId: session.user.id, rows }, 'cto.export_cancelled');
      // Not awaited: a batch may still be in flight, and the generator stops once it lands.
      void batches.return(undefined).catch(() => undefined);
    },
  });

  return new Response(body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${ctoCsvFilename(query, todayISO())}"`,
      'Cache-Control': 'private, no-store',
    },
  });
});
