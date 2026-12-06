import { AppError } from '@/lib/api/errors';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { requireApiSession } from '@/lib/auth/session';
import { getBalanceSummaries } from '@/lib/data/leave-balances';
import { getMyRequests, submitLeaveRequest } from '@/lib/data/leave-requests';
import { claimApiRequest } from '@/lib/data/rate-limits';
import { getTeamRequests } from '@/lib/data/team';
import { notifyRequestSubmitted } from '@/lib/notifications';
import { type MyLeaveResult, type TeamQueueResult } from '@/lib/types/domain';
import { leaveRequestSchema, leaveRequestsQuerySchema } from '@/lib/validation/leave-request';

/** Personal data: never cached by browsers' shared caches or CDNs. */
const NO_STORE = { headers: { 'Cache-Control': 'private, no-store' } };

/**
 * GET /api/leave-requests
 * - `?scope=mine[&status=…][&cursor=…][&limit=…]` — one page of the caller's own requests (20 by
 *   default, newest first; `nextCursor` fetches the next) plus balances (TASK-012, TASK-024).
 *   200 → MyLeaveResult.
 * - `?scope=team[&view=pending|decided]` — the caller's approval queue (TASK-013, US-04).
 *   200 → TeamQueueResult. 403 for employees.
 * 400 bad query · 401 no session. The user is always the session user; IDs in the query are ignored.
 */
export const GET = withErrorHandling(async (request) => {
  const session = await requireApiSession();
  const query = leaveRequestsQuerySchema.parse(
    Object.fromEntries(request.nextUrl.searchParams.entries()),
  );

  if (query.scope === 'team') {
    if (session.role === 'employee') {
      throw new AppError('FORBIDDEN', 'Only managers and HR have an approval queue');
    }
    const requests = await getTeamRequests({ id: session.user.id, role: session.role }, query.view);
    return ok<TeamQueueResult>({ requests }, NO_STORE);
  }

  const [page, balances] = await Promise.all([
    getMyRequests(session.user.id, {
      status: query.status,
      limit: query.limit,
      cursor: query.cursor,
    }),
    getBalanceSummaries(session.user.id),
  ]);
  return ok<MyLeaveResult>(
    { requests: page.requests, nextCursor: page.nextCursor, balances },
    NO_STORE,
  );
});

/**
 * POST /api/leave-requests — submit a leave request (TASK-011, US-01).
 * Body: LeaveRequestPayload. 201 → SubmitLeaveRequestResult.
 * 400 invalid input (no row is written) · 401 no session · 409 overlapping dates ·
 * 429 too many submissions (20 an hour, with Retry-After).
 */
export const POST = withErrorHandling(async (request) => {
  // The requester is always the session user — never an ID from the body.
  const session = await requireApiSession();
  // Before reading the body or doing any work: 429 over the limit (TASK-027).
  await claimApiRequest(session.user.id, 'submit');

  // JSON only: a cross-site HTML form can't send application/json without a CORS preflight.
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('application/json')) {
    throw new AppError('VALIDATION_ERROR', 'Send the request body as JSON');
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new AppError('VALIDATION_ERROR', 'Request body is not valid JSON');
  }

  const input = leaveRequestSchema.parse(body);
  const result = await submitLeaveRequest(session.user.id, input);
  // Committed: tell the approver. Sent after the response; a failure never affects this (TASK-025).
  await notifyRequestSubmitted(result.request.id);
  return ok(result, { status: 201 });
});
