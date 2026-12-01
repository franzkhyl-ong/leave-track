import { AppError } from '@/lib/api/errors';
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
  // JSON only: a cross-site HTML form can't send application/json without a CORS preflight.
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('application/json')) {
    throw new AppError('VALIDATION_ERROR', 'Send the changes as JSON');
  }
  const body: unknown = await request.json().catch(() => {
    throw new AppError('VALIDATION_ERROR', 'Send the changes as JSON');
  });
  const { changes } = policyUpdateSchema.parse(body);
  const result = await setPolicies(changes, session.user.id);
  return ok(result, { headers: { 'Cache-Control': 'private, no-store' } });
});
