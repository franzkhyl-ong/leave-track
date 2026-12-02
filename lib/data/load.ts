import { AppError } from '@/lib/api/errors';
import { logger } from '@/lib/logger';
import { captureError } from '@/lib/monitoring/sentry';

export type Loaded<T> = { data: T; error: null } | { data: null; error: string };

/**
 * Runs a page's data read and turns a failure into a message for the component's
 * `error` prop, instead of crashing the page into the error boundary. Call it AFTER
 * requireSession(), so auth redirects are never caught here.
 *
 * @param what — plain words for the message, e.g. "balance".
 */
export async function loadOrError<T>(load: () => Promise<T>, what: string): Promise<Loaded<T>> {
  try {
    return { data: await load(), error: null };
  } catch (error) {
    if (error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE') {
      return {
        data: null,
        error: `The database isn’t configured, so your ${what} can’t be shown.`,
      };
    }
    logger.error({ err: error, what }, 'Page data load failed');
    await captureError(error, { source: 'page-load', tags: { what } });
    return { data: null, error: `Couldn’t load your ${what}. Try again in a moment.` };
  }
}
