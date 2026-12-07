import { BODY_LIMITS, readJson } from '@/lib/api/body';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { requireApiSession } from '@/lib/auth/session';
import { cancelLeaveRequest } from '@/lib/data/leave-requests';
import { claimApiRequest } from '@/lib/data/rate-limits';
import { type CancelOutcome } from '@/lib/types/domain';
import { cancelSchema } from '@/lib/validation/cancel';
import { requestIdSchema } from '@/lib/validation/decision';

/**
 * POST /api/leave-requests/:id/cancel — the employee withdraws their own pending request
 * (TASK-036). Body: `{}`. 200 → CancelOutcome (also for a request already cancelled: a retry
 * succeeds). 400 invalid id or body · 401 no session · 403 not your request (unknown, someone
 * else's, or deleted — the same answer for all) · 409 already approved or rejected · 429 too many
 * (20 an hour, with Retry-After). The canceller is always the session user. No email: the request
 * simply leaves the manager's queue (EPIC-4).
 */
export const POST = withErrorHandling<{ id: string }>(async (request, { params }) => {
  const session = await requireApiSession();
  // Before reading the body or doing any work: 429 over the limit (TASK-027).
  await claimApiRequest(session.user.id, 'cancel');
  const requestId = requestIdSchema.parse((await params).id);

  // JSON only, capped (TASK-028): a cross-site form can't send JSON without a preflight.
  cancelSchema.parse(await readJson(request, BODY_LIMITS.small));

  const outcome = await cancelLeaveRequest(session.user.id, requestId);
  return ok<CancelOutcome>(outcome, { headers: { 'Cache-Control': 'private, no-store' } });
});
