import { AppError } from '@/lib/api/errors';
import { withErrorHandling } from '@/lib/api/handler';
import { requireApiSession } from '@/lib/auth/session';
import { claimApiRequest } from '@/lib/data/rate-limits';
import { getRequestDetails } from '@/lib/data/request-details';
import { icsFilename, requestIcs } from '@/lib/export/ics';
import { logger } from '@/lib/logger';
import { requestIdSchema } from '@/lib/validation/decision';

/**
 * GET /api/leave-requests/:id/calendar — one approved request as an .ics file for a calendar app
 * (TASK-044). Who may download it is the request page's own scope, in SQL (TASK-041): the
 * requester, their manager, whoever decided it, and HR. 200 → text/calendar attachment · 400 bad
 * id · 401 no session · 404 not found — unknown, not yours, deleted or not approved, one answer for
 * all · 429 over 30 an hour (Retry-After).
 */
export const GET = withErrorHandling<{ id: string }>(async (_request, { params }) => {
  const session = await requireApiSession();
  // A mistyped link doesn't spend one of the 30 an hour (as the audit export does).
  const requestId = requestIdSchema.parse((await params).id);
  // Then, before any read: 429 over the limit (TASK-027).
  await claimApiRequest(session.user.id, 'calendar');

  const details = await getRequestDetails(session.user.id, requestId);
  // Only approved leave goes in a calendar: pending may still be rejected.
  if (!details || details.request.status !== 'approved') {
    throw new AppError('NOT_FOUND', 'Leave request not found');
  }

  logger.info({ userId: session.user.id, requestId }, 'request.calendar_downloaded');
  return new Response(requestIcs(details.request, { viewerId: session.user.id }), {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${icsFilename(details.request)}"`,
      'Cache-Control': 'private, no-store',
    },
  });
});
