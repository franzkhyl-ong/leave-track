import { AppError } from '@/lib/api/errors';

/**
 * Database outages (TASK-030, backlog #18, #30) — what users see while the database can't be
 * reached, most likely a paused Supabase Free project (ADR-LeaveTrack-E004).
 *
 * - `isDatabaseUnavailable()` says whether an error means "can't reach the database", by code
 *   only. Anything else is a real failure and stays a 500. Its cause chain is not followed: a
 *   failed `fetch` (Sentry, Supabase Auth) carries the same network codes in its cause.
 * - A real outage marks the database **known down** for 10 s in this instance; `getDb()` then
 *   fails at once instead of waiting for another connection to time out. The first request
 *   after the window tries for real. Kept on globalThis: the proxy and the pages are separate
 *   bundles in one process.
 * - Every caller turns it into one error, `DatabaseUnavailableError` (503, Retry-After), whose
 *   message never names the host, the role or the project.
 */

/** Node's network errors: nothing answered, or the name didn't resolve. */
const NETWORK_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

/** postgres.js's own: the connection timed out, or closed under a query. */
const DRIVER_CODES = new Set([
  'CONNECT_TIMEOUT',
  'CONNECTION_CLOSED',
  'CONNECTION_ENDED',
  'CONNECTION_DESTROYED',
]);

/**
 * SQLSTATEs: connection exceptions (class 08), the server shutting down or starting up
 * (57P01–57P03), too many connections (53300).
 */
const UNAVAILABLE_SQLSTATE = /^(?:08[0-9A-Z]{3}|57P0[1-3]|53300)$/;

/**
 * Supabase's pooler (Supavisor) when the project is paused — seen in production, 2026-12-06:
 * `XX000`, FATAL, "(ENOTFOUND) tenant/user <role>.<project> not found". XX000 alone is Postgres's
 * "internal error", so only this message counts. A wrong role in DATABASE_URL looks the same; the
 * runbook says so.
 */
const POOLER_TENANT_NOT_FOUND = /\btenant\/user\b.*\bnot found\b/i;

export const KNOWN_DOWN_MS = 10_000;
export const RETRY_AFTER_SECONDS = 30;
export const UNAVAILABLE_MESSAGE = 'LeaveTrack is temporarily unavailable. Try again in a moment.';

/** The one error an outage becomes: 503 SERVICE_UNAVAILABLE with Retry-After. */
export class DatabaseUnavailableError extends AppError {
  constructor(cause?: unknown) {
    super(
      'SERVICE_UNAVAILABLE',
      UNAVAILABLE_MESSAGE,
      cause === undefined
        ? { retryAfterSeconds: RETRY_AFTER_SECONDS }
        : { cause, retryAfterSeconds: RETRY_AFTER_SECONDS },
    );
    this.name = 'DatabaseUnavailableError';
  }
}

function isUnreachable(error: unknown, depth = 0): boolean {
  if (typeof error !== 'object' || error === null || depth > 3) return false;
  const { code, message, errors } = error as {
    code?: unknown;
    message?: unknown;
    errors?: unknown;
  };
  if (typeof code === 'string') {
    if (NETWORK_CODES.has(code) || DRIVER_CODES.has(code) || UNAVAILABLE_SQLSTATE.test(code)) {
      return true;
    }
    if (code === 'XX000' && typeof message === 'string' && POOLER_TENANT_NOT_FOUND.test(message)) {
      return true;
    }
  }
  // Node tries each address of a name in turn and throws them together (AggregateError).
  return Array.isArray(errors) && errors.some((inner) => isUnreachable(inner, depth + 1));
}

/** Whether `error` means the database can't be reached (or is already known to be down). */
export function isDatabaseUnavailable(error: unknown): boolean {
  return error instanceof DatabaseUnavailableError || isUnreachable(error);
}

const state = globalThis as unknown as { __leaveTrackDbDownUntil?: number };

export function isDatabaseKnownDown(now = Date.now()): boolean {
  return (state.__leaveTrackDbDownUntil ?? 0) > now;
}

/** Tests only: forget a recorded outage. */
export function resetDatabaseAvailability(): void {
  delete state.__leaveTrackDbDownUntil;
}

/**
 * For a catch block: an outage comes back as a `DatabaseUnavailableError` (and a real one marks
 * the database known down); anything else comes back as `null`. A fast failure from the
 * known-down window never extends it — otherwise steady traffic would keep the app "down" after
 * the database came back.
 */
export function asDatabaseUnavailable(
  error: unknown,
  now = Date.now(),
): DatabaseUnavailableError | null {
  if (error instanceof DatabaseUnavailableError) return error;
  if (!isUnreachable(error)) return null;
  state.__leaveTrackDbDownUntil = now + KNOWN_DOWN_MS;
  return new DatabaseUnavailableError(error);
}
