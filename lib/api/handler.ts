import { type NextRequest } from 'next/server';
import { ZodError } from 'zod';
import { AppError } from '@/lib/api/errors';
import { fail } from '@/lib/api/response';
import { logger } from '@/lib/logger';

type RouteContext<P> = { params: Promise<P> };
type RouteHandler<P> = (request: NextRequest, context: RouteContext<P>) => Promise<Response>;

/**
 * Wrap every route handler. Maps AppError / ZodError to the standard error
 * envelope and logs anything unexpected without leaking it to the client.
 */
export function withErrorHandling<P = Record<string, never>>(
  handler: RouteHandler<P>,
): RouteHandler<P> {
  return async (request, context) => {
    try {
      return await handler(request, context);
    } catch (error) {
      if (error instanceof AppError) {
        if (error.status >= 500) {
          logger.error({ err: error, path: request.nextUrl.pathname }, error.message);
        }
        return fail(error.code, error.message);
      }
      if (error instanceof ZodError) {
        const message = error.issues[0]?.message ?? 'Invalid request';
        return fail('VALIDATION_ERROR', message);
      }
      logger.error(
        { err: error, path: request.nextUrl.pathname, method: request.method },
        'Unhandled route error',
      );
      return fail('INTERNAL', 'Something went wrong. Please try again.');
    }
  };
}
