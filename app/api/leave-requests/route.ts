import { AppError } from '@/lib/api/errors';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { requireApiSession } from '@/lib/auth/session';
import { getBalanceSummaries } from '@/lib/data/leave-balances';
import { getMyRequests, submitLeaveRequest } from '@/lib/data/leave-requests';
import { type MyLeaveResult } from '@/lib/types/domain';
import { leaveRequestSchema, leaveRequestsQuerySchema } from '@/lib/validation/leave-request';

/**
 * GET /api/leave-requests?scope=mine[&status=…] — the caller's own requests plus their
 * balances (TASK-012, US-02). 200 → MyLeaveResult. 400 bad query · 401 no session.
 * Only the session user's data is ever returned; a userId in the query is ignored.
 */
export const GET = withErrorHandling(async (request) => {
  const session = await requireApiSession();
  const query = leaveRequestsQuerySchema.parse(
    Object.fromEntries(request.nextUrl.searchParams.entries()),
  );
  const [requests, balances] = await Promise.all([
    getMyRequests(session.user.id, { status: query.status }),
    getBalanceSummaries(session.user.id),
  ]);
  // Personal data: never cached by browsers' shared caches or CDNs.
  return ok<MyLeaveResult>(
    { requests, balances },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
});

/**
 * POST /api/leave-requests — submit a leave request (TASK-011, US-01).
 * Body: LeaveRequestPayload. 201 → SubmitLeaveRequestResult.
 * 400 invalid input (no row is written) · 401 no session · 409 overlapping dates.
 */
export const POST = withErrorHandling(async (request) => {
  // The requester is always the session user — never an ID from the body.
  const session = await requireApiSession();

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
  return ok(result, { status: 201 });
});
