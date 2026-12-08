import { withErrorHandling } from '@/lib/api/handler';
import { requireApiSession } from '@/lib/auth/session';
import { claimApiRequest } from '@/lib/data/rate-limits';
import { CALENDAR_EXPORT_LIMIT, getCalendarExport } from '@/lib/data/team';
import { calendarFilename, calendarIcs } from '@/lib/export/ics';
import { logger } from '@/lib/logger';
import { resolveCalendarView } from '@/lib/validation/calendar';

/**
 * GET /api/calendar/export[?view=team] — the Calendar page's "Add to calendar" (TASK-050): every
 * approved leave from today on in the tab being viewed, as one .ics file. Who is asking and their
 * role come from the session; the tab only picks which of their own scopes (`team` from an
 * employee is their own leave). Scope in SQL (getCalendarExport). 200 → text/calendar attachment
 * (a calendar with no events when there's no leave) · 401 no session · 429 over 30 an hour,
 * shared with the per-request file (Retry-After).
 */
export const GET = withErrorHandling(async (request) => {
  const session = await requireApiSession();
  await claimApiRequest(session.user.id, 'calendar');

  const view = resolveCalendarView(
    request.nextUrl.searchParams.get('view') ?? undefined,
    session.role,
  );
  const requests = await getCalendarExport({ id: session.user.id, role: session.role }, view);

  logger.info(
    { userId: session.user.id, view, events: requests.length },
    'calendar.export_downloaded',
  );
  // At the cap, later leave may be missing from the file: visible in the logs (code review).
  if (requests.length >= CALENDAR_EXPORT_LIMIT) {
    logger.warn({ userId: session.user.id, view }, 'calendar.export_at_limit');
  }
  return new Response(calendarIcs(requests, { viewerId: session.user.id }), {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${calendarFilename(view)}"`,
      'Cache-Control': 'private, no-store',
    },
  });
});
