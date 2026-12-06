import { AppError } from '@/lib/api/errors';
import { BODY_LIMITS, readJson } from '@/lib/api/body';
import { withErrorHandling } from '@/lib/api/handler';
import { ok } from '@/lib/api/response';
import { requireApiSession } from '@/lib/auth/session';
import { setPolicies } from '@/lib/data/policies';
import { policyUpdateSchema } from '@/lib/validation/policies';

/**
 * PUT /api/policies — set monthly accrual rates (TASK-022). HR only. Body:
 * `{ changes: [{ userId, leaveTypeId, rate, expected }] }`, all applied or none.
 * 200 → `{ changed }` (same-value changes are skipped, not recorded).
 * 400 bad input, a type without a balance (Unpaid), or a leaver · 401 no session ·
 * 403 not HR · 409 a rate changed since the editor opened it.
 * Who made the change comes from the session, never from the body.
 */
export const PUT = withErrorHandling(async (request) => {
  const session = await requireApiSession();
  if (session.role !== 'hr_admin') {
    throw new AppError('FORBIDDEN', 'Only HR can change leave policies');
  }
  // JSON only, at most 512 KB (TASK-028): a cross-site form can't send JSON without a preflight.
  const body = await readJson(request, BODY_LIMITS.policies, 'Send the changes as JSON');
  const { changes } = policyUpdateSchema.parse(body);
  const result = await setPolicies(changes, session.user.id);
  return ok(result, { headers: { 'Cache-Control': 'private, no-store' } });
});
