import { AppError } from '@/lib/api/errors';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { requireApiSession } from '@/lib/auth/session';
import { claimApiRequest } from '@/lib/data/rate-limits';
import { decideLeaveRequest } from '@/lib/data/team';
import { notifyRequestDecided } from '@/lib/notifications';
import { type DecisionOutcome } from '@/lib/types/domain';
import { decisionSchema, requestIdSchema } from '@/lib/validation/decision';

/**
 * POST /api/leave-requests/:id/decision — approve or reject a request (TASK-014, US-03).
 * Body: DecisionPayload (`{ decision: 'approve' }` or `{ decision: 'reject', reason }`).
 * 200 → DecisionOutcome.
 * 400 invalid id or body · 401 no session · 403 not a request you review (unknown, another
 * team's, your own, or deleted — the same answer for all) · 409 already decided ·
 * 429 too many decisions (120 per 10 minutes, with Retry-After).
 * The approver is always the session user; IDs in the body are ignored.
 */
export const POST = withErrorHandling<{ id: string }>(async (request, { params }) => {
  const session = await requireApiSession();
  // Before reading the body or doing any work: 429 over the limit (TASK-027).
  await claimApiRequest(session.user.id, 'decide');
  const requestId = requestIdSchema.parse((await params).id);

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

  const decision = decisionSchema.parse(body);
  const outcome = await decideLeaveRequest(
    { id: session.user.id, role: session.role },
    requestId,
    decision,
  );
  // Committed (with its audit row): tell the employee. Sent after the response; a failure never
  // affects the decision (TASK-025).
  await notifyRequestDecided(outcome.requestId);
  return ok<DecisionOutcome>(outcome, { headers: { 'Cache-Control': 'private, no-store' } });
});
