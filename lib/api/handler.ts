import { type NextRequest } from 'next/server';
import { ZodError } from 'zod';
import { AppError } from '@/lib/api/errors';
import { fail } from '@/lib/api/response';
import { asDatabaseUnavailable } from '@/lib/db/availability';
import { logger } from '@/lib/logger';
import { captureError } from '@/lib/monitoring/sentry';

type RouteContext<P> = { params: Promise<P> };
type RouteHandler<P> = (request: NextRequest, context: RouteContext<P>) => Promise<Response>;

/**
 * Wrap every route handler. Maps AppError / ZodError to the standard error
 * envelope and logs anything unexpected without leaking it to the client. Unexpected errors
 * and 5xx AppErrors also go to the error tracker (TASK-023); expected 4xx never do. A database
 * that can't be reached is a 503 with Retry-After, not a 500 (TASK-030, #18).
 */
export function withErrorHandling<P = Record<string, never>>(
  handler: RouteHandler<P>,
): RouteHandler<P> {
  return async (request, context) => {
    try {
      return await handler(request, context);
    } catch (thrown) {
      const error = asDatabaseUnavailable(thrown) ?? thrown;
      if (error instanceof AppError) {
        if (error.status >= 500) {
          logger.error({ err: error, path: request.nextUrl.pathname }, error.message);
          await captureError(error, {
            source: 'route',
            path: request.nextUrl.pathname,
            method: request.method,
          });
        }
        return fail(
          error.code,
          error.message,
          error.retryAfterSeconds === undefined
            ? undefined
            : { headers: { 'Retry-After': String(error.retryAfterSeconds) } },
        );
      }
      if (error instanceof ZodError) {
        const message = error.issues[0]?.message ?? 'Invalid request';
        return fail('VALIDATION_ERROR', message);
      }
      logger.error(
        { err: error, path: request.nextUrl.pathname, method: request.method },
        'Unhandled route error',
      );
      await captureError(error, {
        source: 'route',
        path: request.nextUrl.pathname,
        method: request.method,
      });
      return fail('INTERNAL', 'Something went wrong. Please try again.');
    }
  };
}
