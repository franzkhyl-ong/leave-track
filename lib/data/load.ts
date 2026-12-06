import { AppError } from '@/lib/api/errors';
import { logger } from '@/lib/logger';
import { captureError } from '@/lib/monitoring/sentry';

export type Loaded<T> = { data: T; error: null } | { data: null; error: string };

/**
 * Runs a page's data read and turns a failure into a message for the component's
 * `error` prop, instead of crashing the page into the error boundary. Call it AFTER
 * requireSession(), so auth redirects are never caught here.
 *
 * @param phrase — what failed, as it reads in a sentence: "your balance" for the user's own
 *   data, "the audit report" for the organisation's (#35).
 */
export async function loadOrError<T>(load: () => Promise<T>, phrase: string): Promise<Loaded<T>> {
  try {
    return { data: await load(), error: null };
  } catch (error) {
    if (error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE') {
      return {
        data: null,
        error: `The database isn’t configured, so ${phrase} can’t be shown.`,
      };
    }
    // The short label ("balance") for logs and Sentry, without "your" / "the".
    const what = phrase.replace(/^(your|the)\s+/, '');
    logger.error({ err: error, what }, 'Page data load failed');
    await captureError(error, { source: 'page-load', tags: { what } });
    return { data: null, error: `Couldn’t load ${phrase}. Try again in a moment.` };
  }
}
