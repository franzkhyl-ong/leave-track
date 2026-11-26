import { AppError } from '@/lib/api/errors';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { requireApiSession } from '@/lib/auth/session';
import { submitLeaveRequest } from '@/lib/data/leave-requests';
import { leaveRequestSchema } from '@/lib/validation/leave-request';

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
