/**
 * Browser error reporting (TASK-032, backlog #52, ADR-LeaveTrack-E005 amendment). Runs in the
 * browser — so no server modules, no SDK, nothing to configure. A report goes to our own
 * `/api/client-errors`, which scrubs it and forwards it to Sentry like any server error: the DSN
 * stays on the server, and the CSP keeps `connect-src 'self'`.
 *
 * Only these fields are ever collected: the error's type, message and stack, the page's **path**
 * (never its query string or fragment), and Next's digest. Never form values, the DOM, cookies,
 * storage or console output (AC3). The same error is sent once, and at most 5 a page load (plus
 * one error-screen report, which noise before it can't crowd out).
 * Reporting never throws and never waits: a report still goes out when the page is closing.
 */

export const CLIENT_ERRORS_PATH = '/api/client-errors';
export const MAX_REPORTS_PER_PAGE = 5;

export type BrowserErrorKind = 'boundary' | 'uncaught' | 'rejection';

export interface BrowserErrorReport {
  kind: BrowserErrorKind;
  type: string;
  message: string;
  stack?: string;
  path: string;
  digest?: string;
}

/** Field lengths — the endpoint's schema accepts exactly these (lib/validation/client-error.ts). */
export const REPORT_LIMITS = {
  type: 100,
  message: 1000,
  stack: 8000,
  path: 200,
  digest: 64,
} as const;

let seenErrors = new WeakSet<object>();
let seenKeys = new Set<string>();
let sent = 0;
let boundarySent = false;

/** Tests only: start a fresh page load. */
export function resetBrowserReporting(): void {
  seenErrors = new WeakSet();
  seenKeys = new Set();
  sent = 0;
  boundarySent = false;
}

function describe(error: unknown): Pick<BrowserErrorReport, 'type' | 'message' | 'stack'> {
  if (error instanceof Error) {
    return {
      type: error.name || 'Error',
      message: error.message,
      ...(typeof error.stack === 'string' ? { stack: error.stack } : {}),
    };
  }
  if (typeof error === 'string') return { type: 'string', message: error };
  return { type: error === null ? 'null' : typeof error, message: String(error) };
}

/** Control characters the endpoint refuses (an ANSI colour, a NUL): dropped, not the report. */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const clean = (text: string, max: number) => text.replace(CONTROL, '').slice(0, max);

export function buildReport(error: unknown, kind: BrowserErrorKind): BrowserErrorReport {
  const { type, message, stack } = describe(error);
  const digest =
    typeof error === 'object' && error !== null && 'digest' in error
      ? String((error as { digest: unknown }).digest)
      : undefined;
  return {
    kind,
    type: clean(type, REPORT_LIMITS.type) || 'Error',
    message: clean(message, REPORT_LIMITS.message),
    ...(stack ? { stack: clean(stack, REPORT_LIMITS.stack) } : {}),
    // The path only: a query string or fragment can carry anything (AC3).
    path: (window.location.pathname || '/').slice(0, REPORT_LIMITS.path),
    ...(digest ? { digest: clean(digest, REPORT_LIMITS.digest) } : {}),
  };
}

function send(body: string): void {
  try {
    const blob = new Blob([body], { type: 'application/json' });
    if (navigator.sendBeacon?.(CLIENT_ERRORS_PATH, blob)) return;
  } catch {
    // Fall back to fetch below.
  }
  try {
    void fetch(CLIENT_ERRORS_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
      credentials: 'same-origin',
    }).catch(() => undefined);
  } catch {
    // Reporting must never break the page — and never reports its own failure.
  }
}

/** Reports one browser error, once. Never throws. */
export function reportBrowserError(error: unknown, kind: BrowserErrorKind): void {
  try {
    // An error screen's report always gets through once, however noisy the page was before it.
    const reserved = kind === 'boundary' && !boundarySent;
    if (sent >= MAX_REPORTS_PER_PAGE && !reserved) return;
    if (typeof error === 'object' && error !== null) {
      if (seenErrors.has(error)) return;
      seenErrors.add(error);
    }
    const report = buildReport(error, kind);
    const key = `${report.type}|${report.message}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    sent += 1;
    if (kind === 'boundary') boundarySent = true;
    send(JSON.stringify(report));
  } catch {
    // As above.
  }
}

/** A browser extension's own errors aren't ours to report. */
const EXTENSION = /\b(?:chrome|moz|safari(?:-web)?)-extension:\/\//;

function fromExtension(event: ErrorEvent): boolean {
  return (
    EXTENSION.test(event.filename ?? '') ||
    (event.error instanceof Error && EXTENSION.test(event.error.stack ?? ''))
  );
}

function onError(event: ErrorEvent): void {
  // A script from another origin shows only "Script error." with no error object: nothing to act on.
  if (event.error === null || event.error === undefined) {
    if (!event.message || event.message === 'Script error.') return;
  }
  if (fromExtension(event)) return;
  reportBrowserError(event.error ?? event.message, 'uncaught');
}

function onRejection(event: PromiseRejectionEvent): void {
  reportBrowserError(event.reason, 'rejection');
}

/**
 * Reports errors nothing else catches — a throwing event handler or timer, a promise nobody
 * awaited. Render errors are caught by app/error.tsx and global-error.tsx, which report them
 * themselves. Returns the cleanup.
 */
export function watchBrowserErrors(): () => void {
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  return () => {
    window.removeEventListener('error', onError);
    window.removeEventListener('unhandledrejection', onRejection);
  };
}
