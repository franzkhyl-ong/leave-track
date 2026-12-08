import { BODY_LIMITS, readJson } from '@/lib/api/body';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { requireApiSession } from '@/lib/auth/session';
import { submitCtoClaim } from '@/lib/data/cto-claims';
import { claimApiRequest } from '@/lib/data/rate-limits';
import { notifyCtoClaimSubmitted } from '@/lib/notifications';
import { type CtoClaim } from '@/lib/types/domain';
import { ctoClaimSchema } from '@/lib/validation/cto';

/**
 * POST /api/cto-claims — claim CTO for a day worked extra (TASK-047). Body: `{ days, workedOn,
 * reason }`; the claimant is the session user. It goes to the same reviewer as their leave.
 * 201 → CtoClaim · 400 invalid body, a future day, or one whose credit would already have expired ·
 * 401 no session · 429 over the submit limit (shared with leave requests). Once saved, its reviewer
 * is emailed (TASK-049).
 */
export const POST = withErrorHandling(async (request) => {
  const session = await requireApiSession();
  await claimApiRequest(session.user.id, 'submit');
  const input = ctoClaimSchema.parse(await readJson(request, BODY_LIMITS.small));
  const claim = await submitCtoClaim(session.user.id, input);
  await notifyCtoClaimSubmitted(claim.id);
  return ok<CtoClaim>(claim, { status: 201 });
});
