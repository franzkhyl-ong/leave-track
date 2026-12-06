import { AppError } from '@/lib/api/errors';
import { asDatabaseUnavailable } from '@/lib/db/availability';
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
    // The short label ("balance") for logs and Sentry, without "your" / "the".
    const what = phrase.replace(/^(your|the)\s+/, '');
    const outage = asDatabaseUnavailable(error);
    if (outage) {
      // One report per outage (per instance), whichever page saw it (lib/monitoring/sentry.ts, TASK-030).
      logger.error({ err: error, what }, 'Page data load failed: database unavailable');
      await captureError(outage, { source: 'page-load', tags: { what } });
      return {
        data: null,
        error: `LeaveTrack is temporarily unavailable, so ${phrase} can’t be shown. Try again in a moment.`,
      };
    }
    if (error instanceof AppError && error.code === 'SERVICE_UNAVAILABLE') {
      return {
        data: null,
        error: `The database isn’t configured, so ${phrase} can’t be shown.`,
      };
    }
    logger.error({ err: error, what }, 'Page data load failed');
    await captureError(error, { source: 'page-load', tags: { what } });
    return { data: null, error: `Couldn’t load ${phrase}. Try again in a moment.` };
  }
}
