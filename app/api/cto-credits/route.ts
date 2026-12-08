import { BODY_LIMITS, readJson } from '@/lib/api/body';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { requireApiSession } from '@/lib/auth/session';
import { grantCtoCredit } from '@/lib/data/cto';
import { claimApiRequest } from '@/lib/data/rate-limits';
import { logger } from '@/lib/logger';
import { notifyCtoCredited } from '@/lib/notifications';
import { type CtoGrantOutcome } from '@/lib/types/domain';
import { ctoGrantSchema } from '@/lib/validation/cto';

/**
 * POST /api/cto-credits — credit CTO to someone who worked extra (TASK-046). Body: `{ userId, days,
 * workedOn, reason }`. A manager credits their direct reports, HR the people with no manager —
 * checked in the insert itself (lib/data/cto.ts). 201 → CtoGrantOutcome · 400 invalid body, a
 * future day, or one whose credit would already have expired · 401 no session · 403 not someone you
 * review (another team, a leaver, unknown, yourself as HR — one answer for all), or an employee ·
 * 429 over 60 an hour (Retry-After). The granter is always the session user. Once saved, the person
 * credited is emailed (TASK-049).
 */
export const POST = withErrorHandling(async (request) => {
  const session = await requireApiSession();
  // Before reading the body or doing any work: 429 over the limit (TASK-027).
  await claimApiRequest(session.user.id, 'cto_grant');
  const input = ctoGrantSchema.parse(await readJson(request, BODY_LIMITS.small));

  const outcome = await grantCtoCredit({ id: session.user.id, role: session.role }, input);
  logger.info(
    { grantedBy: session.user.id, userId: outcome.userId, days: outcome.days },
    'cto.credit_granted',
  );
  await notifyCtoCredited(outcome.creditId);
  return ok<CtoGrantOutcome>(outcome, { status: 201 });
});
