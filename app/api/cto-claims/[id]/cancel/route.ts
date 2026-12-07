import { BODY_LIMITS, readJson } from '@/lib/api/body';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { requireApiSession } from '@/lib/auth/session';
import { cancelCtoClaim } from '@/lib/data/cto-claims';
import { claimApiRequest } from '@/lib/data/rate-limits';
import { type CtoClaimOutcome } from '@/lib/types/domain';
import { cancelSchema } from '@/lib/validation/cancel';
import { requestIdSchema } from '@/lib/validation/decision';

/**
 * POST /api/cto-claims/:id/cancel — the claimant withdraws a pending CTO claim (TASK-047). Body:
 * `{}`. 200 → CtoClaimOutcome (also for one already cancelled: a retry succeeds) · 400 · 401 ·
 * 403 not your claim (unknown or someone else's) · 409 already decided · 429 over the cancel limit.
 */
export const POST = withErrorHandling<{ id: string }>(async (request, { params }) => {
  const session = await requireApiSession();
  await claimApiRequest(session.user.id, 'cancel');
  const claimId = requestIdSchema.parse((await params).id);
  cancelSchema.parse(await readJson(request, BODY_LIMITS.small));
  return ok<CtoClaimOutcome>(await cancelCtoClaim(session.user.id, claimId));
});
