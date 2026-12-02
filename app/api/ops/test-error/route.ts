import { AppError } from '@/lib/api/errors';
import { withErrorHandling } from '@/lib/api/handler';
import { requireApiSession } from '@/lib/auth/session';

/**
 * POST /api/ops/test-error — HR checks that error tracking works (TASK-023). HR only.
 * It throws on purpose, through the same path as any unexpected error: logged, reported to
 * Sentry (when SENTRY_DSN is set), answered with the standard 500 envelope. The message carries
 * a made-up email and token, so the event in Sentry shows them scrubbed (AC1).
 * 401 no session · 403 not HR · 400 not JSON · 500 the test error.
 */

class MonitoringTestError extends Error {
  constructor() {
    super(
      'LeaveTrack test error, sent by HR to check error tracking. These must arrive scrubbed: ' +
        'maya.santos@example.com and Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJkZW1vIn0.c2lnbmF0dXJl',
    );
    this.name = 'MonitoringTestError';
  }
}

export const POST = withErrorHandling(async (request) => {
  const session = await requireApiSession();
  if (session.role !== 'hr_admin') {
    throw new AppError('FORBIDDEN', 'Only HR can send a test error');
  }
  // JSON only: a cross-site HTML form can't send application/json without a CORS preflight.
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('application/json')) {
    throw new AppError('VALIDATION_ERROR', 'Send the request as JSON');
  }
  throw new MonitoringTestError();
});
