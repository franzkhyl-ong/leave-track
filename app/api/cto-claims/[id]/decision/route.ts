import { BODY_LIMITS, readJson } from '@/lib/api/body';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { requireApiSession } from '@/lib/auth/session';
import { decideCtoClaim } from '@/lib/data/cto-claims';
import { claimApiRequest } from '@/lib/data/rate-limits';
import { logger } from '@/lib/logger';
import { notifyCtoClaimDecided } from '@/lib/notifications';
import { type CtoClaimOutcome } from '@/lib/types/domain';
import { claimIdSchema } from '@/lib/validation/cto';
import { decisionSchema } from '@/lib/validation/decision';

/**
 * POST /api/cto-claims/:id/decision — approve or reject a CTO claim (TASK-047). Body as a leave
 * decision: `{ decision: 'approve' }` or `{ decision: 'reject', reason }`. Approving creates the
 * credit in the same transaction. 200 → CtoClaimOutcome · 400 invalid id or body, or a day whose
 * credit would already have expired · 401 · 403 not a claim you decide (one answer for all) ·
 * 409 already decided or cancelled · 429 over the decide limit. Once committed, the claimant is
 * emailed (TASK-049).
 */
export const POST = withErrorHandling<{ id: string }>(async (request, { params }) => {
  const session = await requireApiSession();
  await claimApiRequest(session.user.id, 'decide');
  const claimId = claimIdSchema.parse((await params).id);
  const decision = decisionSchema.parse(await readJson(request, BODY_LIMITS.small));
  const outcome = await decideCtoClaim(
    { id: session.user.id, role: session.role },
    claimId,
    decision,
  );
  logger.info({ deciderId: session.user.id, claimId, status: outcome.status }, 'cto.claim_decided');
  await notifyCtoClaimDecided(outcome.claimId);
  return ok<CtoClaimOutcome>(outcome);
});
