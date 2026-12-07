import { AppError } from '@/lib/api/errors';
import { withErrorHandling } from '@/lib/api/handler';
import { requireApiSession } from '@/lib/auth/session';
import { auditEntriesInBatches } from '@/lib/data/audit';
import { claimApiRequest } from '@/lib/data/rate-limits';
import { AUDIT_CSV_HEADER, auditCsvFilename, auditCsvRow } from '@/lib/export/audit-csv';
import { CSV_BOM } from '@/lib/export/csv';
import { logger } from '@/lib/logger';
import { captureError } from '@/lib/monitoring/sentry';
import { todayISO } from '@/lib/utils/dates';
import { auditQuerySchema } from '@/lib/validation/audit';

const PATH = '/api/audit/export';

/** An empty field (`?userId=`) means "no filter", as on the page. */
const param = (search: URLSearchParams, name: string) => search.get(name) || undefined;

/**
 * GET /api/audit/export[?userId=…][&from=YYYY-MM-DD][&to=YYYY-MM-DD] — the audit report as a CSV
 * file (TASK-037, US-05 "produce compliance records on request"). HR only. The same entries as the
 * report — same filters (Philippine days, TASK-038), same order, soft-deleted requests left out —
 * read a batch at a time and streamed, so memory stays flat at any size.
 * 200 → text/csv attachment (UTF-8 with BOM; a header-only file when nothing matches).
 * 400 bad filters · 401 no session · 403 not HR · 429 too many exports (10 an hour).
 * Every refusal comes before the first byte, in the standard envelope. A failure mid-file aborts
 * the download (never a short file passed off as whole) and reaches Sentry.
 */
export const GET = withErrorHandling(async (request) => {
  const session = await requireApiSession();
  if (session.role !== 'hr_admin') {
    throw new AppError('FORBIDDEN', 'Only HR can export the audit report');
  }
  await claimApiRequest(session.user.id, 'export');

  const search = request.nextUrl.searchParams;
  const query = auditQuerySchema.parse({
    userId: param(search, 'userId'),
    from: param(search, 'from'),
    to: param(search, 'to'),
  });

  const encoder = new TextEncoder();
  const batches = auditEntriesInBatches(query);
  let rows = 0;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(CSV_BOM + AUDIT_CSV_HEADER));
    },
    async pull(controller) {
      try {
        const next = await batches.next();
        if (next.done) {
          // Who and how much — never names or email addresses (they're in the file, not the log).
          logger.info(
            {
              userId: session.user.id,
              rows,
              employeeFilter: Boolean(query.userId),
              from: query.from ?? null,
              to: query.to ?? null,
            },
            'audit.exported',
          );
          controller.close();
          return;
        }
        rows += next.value.length;
        controller.enqueue(encoder.encode(next.value.map(auditCsvRow).join('')));
      } catch (error) {
        logger.error({ err: error, path: PATH, rows }, 'audit export failed mid-file');
        await captureError(error, { source: 'route', path: PATH, method: 'GET' });
        controller.error(error);
      }
    },
    async cancel() {
      await batches.return(undefined);
    },
  });

  return new Response(body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${auditCsvFilename(query, todayISO())}"`,
      'Cache-Control': 'private, no-store',
    },
  });
});
