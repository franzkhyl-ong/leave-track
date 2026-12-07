import { AppError } from '@/lib/api/errors';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { requireApiSession } from '@/lib/auth/session';
import { getAuditReport } from '@/lib/data/audit';
import { getEmployee } from '@/lib/data/users';
import { type AuditReportResult } from '@/lib/types/domain';
import { auditQuerySchema } from '@/lib/validation/audit';
import { cursorSchema } from '@/lib/validation/pagination';

/**
 * GET /api/audit/:userId[?from=YYYY-MM-DD&to=YYYY-MM-DD][&cursor=…] — an employee's full decision
 * history (TASK-015, US-05). HR only. Newest first, 100 a page: pass `nextCursor` as `cursor` for
 * the next (TASK-024). Soft-deleted requests are excluded but counted in `retainedDeleted`.
 * `from` / `to` are Philippine calendar days (TASK-038), both ends included.
 * 200 → AuditReportResult.
 * 400 bad id or dates · 401 no session · 403 not HR · 404 no such employee.
 */
export const GET = withErrorHandling<{ userId: string }>(async (request, { params }) => {
  const session = await requireApiSession();
  if (session.role !== 'hr_admin') {
    throw new AppError('FORBIDDEN', 'Only HR can run the audit report');
  }

  const search = request.nextUrl.searchParams;
  const query = auditQuerySchema.parse({
    userId: (await params).userId,
    from: search.get('from') ?? undefined,
    to: search.get('to') ?? undefined,
  });
  // The path always supplies it; this only narrows the type.
  if (!query.userId) throw new AppError('VALIDATION_ERROR', 'Choose an employee from the list');

  const employee = await getEmployee(query.userId);
  if (!employee) throw new AppError('NOT_FOUND', 'No employee with that ID');

  const cursorText = search.get('cursor');
  const cursor = cursorText === null ? undefined : cursorSchema.parse(cursorText);
  const report = await getAuditReport(query, { cursor });
  return ok<AuditReportResult>(
    { employee, ...report },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
});
