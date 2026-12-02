import { z } from 'zod';

/**
 * Keyset pagination (TASK-024, backlog #22), shared by My requests and the audit report — and by
 * their pages and API routes. A cursor is the position of the last row shown — its timestamp (to
 * the microsecond, as Postgres stores it) and id — so the next page is
 * `where (t, id) < (cursor.at, cursor.id)`: an index read however deep you page, and nothing
 * skipped or repeated when new rows arrive. A cursor is a position, never a permission: the
 * query's own WHERE clause still decides whose rows can appear.
 */

export interface Cursor {
  /** A UTC timestamp with microseconds, e.g. 2026-11-20T03:04:05.123456Z. */
  at: string;
  id: string;
}

const AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Page sizes: My requests, and the audit report. */
export const MY_REQUESTS_PAGE_SIZE = 20;
export const AUDIT_PAGE_SIZE = 100;

export const CURSOR_ERROR = 'That page link is out of date — start again from the newest.';

/**
 * The SQL that turns a timestamptz column into a cursor's `at` — microseconds kept (a JS Date
 * would drop them, and a page boundary inside one millisecond would then repeat or skip rows).
 * Compare against it as **text**: `${cursor.at}::text::timestamptz`. A bare `::timestamptz`
 * makes Postgres type the parameter as a timestamp, and postgres.js then sends it through a JS
 * Date — which drops the microseconds again (TASK-024 found rows skipped this way).
 */
export const CURSOR_AT_FORMAT = 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"';

export function encodeCursor(cursor: Cursor): string {
  return Buffer.from(`${cursor.at}|${cursor.id}`, 'utf8').toString('base64url');
}

export function decodeCursor(text: string): Cursor | null {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(text)) return null;
  const [at, id, ...rest] = Buffer.from(text, 'base64url').toString('utf8').split('|');
  if (rest.length > 0 || !at || !id || !AT.test(at) || !UUID.test(id)) return null;
  // A real moment Postgres accepts: no Feb 30 or 24:00 (Date.parse rolls them over; Postgres
  // rejects them → a 500), and no year 0000 (Postgres has none).
  const parsed = new Date(`${at.slice(0, 23)}Z`);
  if (Number.isNaN(parsed.getTime()) || at.startsWith('0000')) return null;
  if (parsed.toISOString().slice(0, 19) !== at.slice(0, 19)) return null;
  return { at, id };
}

/** A `cursor` query parameter → its position, or a 400 with a way back. */
export const cursorSchema = z.string().transform((text, context) => {
  const cursor = decodeCursor(text);
  if (!cursor) {
    context.addIssue({ code: 'custom', message: CURSOR_ERROR });
    return z.NEVER;
  }
  return cursor;
});

export const pageSizeSchema = (fallback: number) =>
  z.coerce
    .number({ error: 'limit must be a number from 1 to 100' })
    .int({ error: 'limit must be a number from 1 to 100' })
    .min(1, { error: 'limit must be a number from 1 to 100' })
    .max(100, { error: 'limit must be a number from 1 to 100' })
    .default(fallback);

/** One page of rows, newest first, and where the next (older) one starts. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/**
 * Splits a `limit + 1` fetch into a page and its next cursor: the extra row only says whether
 * there is more.
 */
export function toPage<R, T>(
  rows: R[],
  limit: number,
  map: (row: R) => T,
  cursorOf: (row: R) => Cursor,
): Page<T> {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items: items.map(map),
    nextCursor: rows.length > limit && last ? encodeCursor(cursorOf(last)) : null,
  };
}
