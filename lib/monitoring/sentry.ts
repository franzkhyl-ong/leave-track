import { randomUUID } from 'node:crypto';
import { after } from 'next/server';
import { DatabaseUnavailableError, isDatabaseUnavailable } from '@/lib/db/availability';
import { getEnv } from '@/lib/env';
import { logger } from '@/lib/logger';

/**
 * Error tracking and the accrual job's monitor (TASK-023, ADR-LeaveTrack-E005), sent to Sentry
 * over its HTTP envelope API — no SDK. We build every event ourselves, so nothing reaches Sentry
 * that isn't listed here: never request headers, cookies, bodies, users or IPs, and every string
 * is scrubbed of emails, tokens and database URLs first (AGENTS.md logging rules, AC1).
 *
 * Reporting never breaks or slows a request: within a request it is sent after the response
 * (`after()`), each send is bounded at 2s, and failures are logged (without the DSN) and swallowed.
 * The same error is sent at most once per 30s, and at most 30 reports a minute per instance — an
 * outage, or someone hammering a failing endpoint, can't spend the free quota (5k a month). A
 * database outage is one error wherever it's seen (proxy, route, page, render): one report per
 * instance every 5 minutes, all grouped by Sentry into one issue (TASK-030).
 * Browser errors arrive through `/api/client-errors` and go out the same way, with the same
 * scrubbing and limits (`captureBrowserError`, TASK-032).
 * No SENTRY_DSN → nothing is sent (dev, CI, previews).
 */

const log = logger.child({ module: 'monitoring' });
const SEND_TIMEOUT_MS = 2000;
const MAX_FRAMES = 50;
/** Scrubbing works on at most this much text — long input stays cheap (no slow regexes). */
const MAX_TEXT = 4000;
const MAX_STACK = 16_000;
const MAX_PATH = 200;
const DUPLICATE_WINDOW_MS = 30_000;
const OUTAGE_WINDOW_MS = 5 * 60_000;
const OUTAGE_KEY = 'database-unavailable';
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 30;
/**
 * Browser reports come from a public endpoint (TASK-032 validate): they get their own, smaller
 * share — at most 10 of the 30 a minute, and 100 a day per instance — so made-up reports can't
 * crowd out server errors or spend the month's quota in an afternoon.
 */
export const BROWSER_LIMITS = { perMinute: 10, perDay: 100 } as const;

/** The accrual job's Sentry Cron monitor. Created by its first check-in. */
export const ACCRUAL_MONITOR = 'accrual-job';

export interface SentryTarget {
  dsn: string;
  envelopeUrl: string;
}

export interface ReportContext {
  /** Where it came from: `route`, `page-load`, `render`, `accrual`, … */
  source: string;
  path?: string;
  method?: string;
  tags?: Record<string, string | undefined>;
}

/** `https://<key>@<host>[/<prefix>]/<projectId>` → where envelopes go. Anything else → null. */
export function parseDsn(value: string | undefined): SentryTarget | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const segments = url.pathname.split('/').filter(Boolean);
  const projectId = segments.pop();
  if (!url.username || !projectId || !/^\d+$/.test(projectId)) return null;
  const prefix = segments.length > 0 ? `/${segments.join('/')}` : '';
  return {
    dsn: value,
    envelopeUrl: `${url.protocol}//${url.host}${prefix}/api/${projectId}/envelope/`,
  };
}

const EMAIL_LOCAL = String.raw`[\p{L}\p{N}._%+-]{1,64}`;
const EMAIL_DOMAIN = String.raw`[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){0,8}\.[\p{L}\p{N}-]{2,63}`;

const SCRUBBERS: ReadonlyArray<[RegExp, string | ((match: string) => string)]> = [
  // URLs with credentials, and any Postgres URL — before emails, since they contain an "@".
  [/\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s/:@]{1,256}:[^\s/@]{1,256}@[^\s'"<>]{1,512}/gi, '[db-url]'],
  [/\bpostgres(?:ql)?:\/\/[^\s'"<>]{1,512}/gi, '[db-url]'],
  // Any other URL keeps its address but loses its query string and fragment, which can carry
  // anything — a name, a date of birth, a search (TASK-032 code review, AC3).
  [/(\bhttps?:\/\/[^\s?#'"<>]{1,512})[?#][^\s'"<>]{0,2048}/gi, '$1'],
  // Supabase's pooler names the role and the project: "tenant/user leavetrack_app.<ref>".
  [/\b(tenant\/user )[^\s'"<>]{1,256}/gi, '$1[tenant]'],
  // Emails: any letters (josé@…, punycode xn--… domains), and URL-encoded ones (a%40b.com).
  [new RegExp(`${EMAIL_LOCAL.replace('%', '')}%40${EMAIL_DOMAIN}`, 'giu'), '[email]'],
  [new RegExp(`${EMAIL_LOCAL}@${EMAIL_DOMAIN}`, 'giu'), '[email]'],
  [/\b(Bearer|Basic)\s+[^\s'",;]+/gi, '$1 [token]'],
  // Secrets after a telling name, whatever their length: token=…, "password": "…", otp: 123456.
  [
    /\b(lt_session|cookie|token|access_token|refresh_token|password|passwd|secret|apikey|api_key|otp|signature|sig)=[^\s;&'",]+/gi,
    '$1=[token]',
  ],
  [
    /\b(token|access_token|refresh_token|password|passwd|secret|apikey|api_key|otp)("?\s*:\s*"?)[^\s;&'",]+/gi,
    '$1$2[token]',
  ],
  // Supabase keys, JWT-like (header.payload.signature), long hex, long base64url.
  [/\bsb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, '[token]'],
  [/\beyJ[A-Za-z0-9_-]{5,}(?:\.[A-Za-z0-9_-]*){0,2}/g, '[token]'],
  [/\b[a-f0-9]{32,}\b/gi, '[token]'],
  [/[A-Za-z0-9_-]{40,}/g, '[token]'],
  // Standard base64 (with + / =) from 32 characters, when it has a digit: never a file path
  // (they start with "/") or a UUID (no + / =), so stack frames and ids stay readable.
  [
    /[A-Za-z0-9+/=_-]{32,}/g,
    (match) =>
      !match.startsWith('/') && /[+/=]/.test(match) && /\d/.test(match) ? '[token]' : match,
  ],
];

/**
 * Removes emails, tokens and credentials from text that is about to leave the server. Long text
 * is cut first, so a huge attacker-supplied path or message can't make it slow.
 */
export function scrub(text: string, max = MAX_TEXT): string {
  return SCRUBBERS.reduce(
    // Two calls, so TypeScript picks the string or the function overload.
    (result, [pattern, replacement]) =>
      typeof replacement === 'string'
        ? result.replace(pattern, replacement)
        : result.replace(pattern, replacement),
    text.slice(0, max),
  );
}

/** A path without its query string or fragment, scrubbed. */
function scrubPath(path: string | undefined): string | undefined {
  return path === undefined ? undefined : scrub(path.split(/[?#]/)[0] ?? '', MAX_PATH);
}

let warnedInvalid = false;

function target(): SentryTarget | null {
  const dsn = getEnv().SENTRY_DSN;
  const parsed = parseDsn(dsn);
  if (dsn && !parsed && !warnedInvalid) {
    warnedInvalid = true;
    log.warn('Monitoring: SENTRY_DSN is not a valid DSN, so error reporting is off');
  }
  return parsed;
}

/** For the HR dashboard: is error reporting on? */
export function isMonitoringOn(): boolean {
  return target() !== null;
}

interface Frame {
  function?: string;
  filename: string;
  lineno?: number;
  colno?: number;
  in_app: boolean;
}

/** V8's "at fn (file:line:col)" — Node, Chrome, Edge, Samsung Internet. */
const V8_FRAME = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/;
/** Safari's and Firefox's "fn@url:line:col" (TASK-032). Only a URL or a path counts as the file. */
const AT_FRAME = /^(?:(.*?)@)?((?:[a-z][a-z0-9+.-]*:\/\/|\/)[^\s]*?):(\d+):(\d+)$/i;

/**
 * Stack lines → Sentry frames, oldest call first. A server stack (Node) starts with its message
 * line; a browser's may not (Safari, Firefox), and its files are URLs — the origin is dropped, so
 * frames read `/_next/static/chunks/…`.
 */
function parseStack(stack: string | undefined, from: 'server' | 'browser' = 'server'): Frame[] {
  if (!stack) return [];
  const frames: Frame[] = [];
  const lines = stack.slice(0, MAX_STACK).split('\n');
  for (const line of from === 'server' ? lines.slice(1, MAX_FRAMES + 1) : lines) {
    if (frames.length >= MAX_FRAMES) break;
    const text = line.slice(0, 1000);
    const match = V8_FRAME.exec(text) ?? (from === 'browser' ? AT_FRAME.exec(text.trim()) : null);
    if (!match) continue;
    const file =
      from === 'browser'
        ? match[2]!.replace(/^https?:\/\/[^/]+/i, '').replace(/[?#].*$/, '')
        : match[2]!;
    const filename = scrub(file);
    frames.push({
      ...(match[1] ? { function: scrub(match[1]) } : {}),
      filename,
      lineno: Number(match[3]),
      colno: Number(match[4]),
      in_app:
        from === 'browser'
          ? filename.startsWith('/_next/')
          : !filename.includes('node_modules') && !filename.startsWith('node:'),
    });
  }
  return frames.slice(0, MAX_FRAMES).reverse();
}

function cleanTags(context: ReportContext): Record<string, string> {
  const tags: Record<string, string | undefined> = {
    source: context.source,
    method: context.method,
    path: scrubPath(context.path),
    ...context.tags,
  };
  return Object.fromEntries(
    Object.entries(tags)
      .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
      .map(([name, value]) => [name, scrub(value, 200)]),
  );
}

function baseEvent(level: 'error' | 'warning' | 'info', context: ReportContext) {
  const env = getEnv();
  return {
    event_id: randomUUID().replaceAll('-', ''),
    timestamp: Date.now() / 1000,
    platform: 'node',
    level,
    logger: 'leave-track',
    environment: env.APP_ENV,
    release: env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local',
    ...(context.path ? { transaction: scrubPath(context.path) } : {}),
    tags: cleanTags(context),
  };
}

/** The envelope for one item. Exported for tests. */
export function buildEnvelope(dsn: string, type: string, payload: object): string {
  const header = { dsn, sent_at: new Date().toISOString() };
  return `${JSON.stringify(header)}\n${JSON.stringify({ type })}\n${JSON.stringify(payload)}\n`;
}

async function send(type: string, payload: object): Promise<void> {
  const to = target();
  if (!to) return;
  try {
    const response = await fetch(to.envelopeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-sentry-envelope' },
      body: buildEnvelope(to.dsn, type, payload),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!response.ok) {
      log.warn({ status: response.status, type }, 'Monitoring: Sentry refused an item');
    }
  } catch (error) {
    // Never the error itself: it can carry the request URL, and with it the DSN.
    log.warn(
      { type, reason: error instanceof Error ? error.name : 'unknown' },
      'Monitoring: could not reach Sentry',
    );
  }
}

/**
 * A Postgres error's SQLSTATE (e.g. 42501), if it is one. Production builds shorten class names,
 * so postgres.js's PostgresError would otherwise show up in Sentry as something like "r4".
 */
function postgresCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  // The pooler's own errors carry only `severity_local` (TASK-030).
  if (!('severity' in error) && !('severity_local' in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : undefined;
}

/** The event for an error (exported for tests). Only the fields listed here are ever sent. */
export function errorEvent(error: unknown, context: ReportContext) {
  const isError = error instanceof Error;
  const sqlState = postgresCode(error);
  const digest =
    typeof error === 'object' && error !== null && 'digest' in error
      ? String((error as { digest: unknown }).digest)
      : undefined;
  const frames = isError ? parseStack(error.stack) : [];
  return {
    ...baseEvent('error', {
      ...context,
      tags: { ...context.tags, ...(digest ? { digest } : {}), ...(sqlState ? { sqlState } : {}) },
    }),
    exception: {
      values: [
        {
          type: sqlState ? 'PostgresError' : scrub(isError ? error.name : typeof error),
          value: scrub(isError ? error.message : String(error)),
          ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
        },
      ],
    },
  };
}

const recent = new Map<string, number>();
let windowStart = 0;
let windowCount = 0;

/**
 * Whether to send this report: the same key at most once per window (30s; 5 minutes for an
 * outage), and at most 30 reports a minute in all (per instance). Check-ins don't go through
 * this — the monitor needs every one.
 */
function admit(key: string, windowMs = DUPLICATE_WINDOW_MS, now = Date.now()): boolean {
  for (const [seen, until] of recent) if (now >= until) recent.delete(seen);
  if (recent.has(key)) return false;
  if (now - windowStart > RATE_WINDOW_MS) {
    windowStart = now;
    windowCount = 0;
  }
  if (windowCount >= RATE_LIMIT) {
    if (windowCount === RATE_LIMIT) log.warn('Monitoring: rate limit reached, dropping reports');
    windowCount += 1;
    return false;
  }
  windowCount += 1;
  if (recent.size < 500) recent.set(key, now + windowMs);
  return true;
}

/**
 * Within a request, sends after the response (users never wait on Sentry; Vercel keeps the
 * function alive for it). Outside one — tests, scripts — sends now.
 */
async function dispatch(job: () => Promise<void>): Promise<void> {
  try {
    after(job);
    return;
  } catch {
    // No request scope.
  }
  await job();
}

/** Reports an unexpected error. Never throws. */
export async function captureError(error: unknown, context: ReportContext): Promise<void> {
  try {
    if (!target()) return;
    if (isDatabaseUnavailable(error)) {
      if (!admit(OUTAGE_KEY, OUTAGE_WINDOW_MS)) return;
      // The driver's own error says what happened (a known-down failure has none).
      const original =
        error instanceof DatabaseUnavailableError && error.cause !== undefined
          ? error.cause
          : error;
      const event = errorEvent(original, {
        ...context,
        tags: { ...context.tags, outage: 'database' },
      });
      await dispatch(() => send('event', { ...event, fingerprint: [OUTAGE_KEY] }));
      return;
    }
    const event = errorEvent(error, context);
    const [exception] = event.exception.values;
    if (!admit(`${context.source}|${exception?.type}|${exception?.value.slice(0, 200)}`)) return;
    await dispatch(() => send('event', event));
  } catch {
    // Reporting must never turn one failure into another.
  }
}

/** What `/api/client-errors` received (TASK-032), plus the coarse browser family it derived. */
export interface BrowserErrorInput {
  kind: string;
  type: string;
  message: string;
  stack?: string;
  path: string;
  digest?: string;
  /** e.g. "Safari mobile" — never the User-Agent string itself. */
  browser: string;
}

/**
 * The event for a browser error (exported for tests). Built only from the fields the endpoint
 * accepted, scrubbed like a server event; the path loses any query string here too (AC3).
 */
export function browserErrorEvent(input: BrowserErrorInput) {
  const frames = parseStack(input.stack, 'browser');
  return {
    ...baseEvent('error', {
      source: 'browser',
      path: input.path,
      tags: { kind: input.kind, browser: input.browser, digest: input.digest },
    }),
    platform: 'javascript',
    exception: {
      values: [
        {
          type: scrub(input.type, 100),
          value: scrub(input.message),
          ...(frames.length > 0 ? { stacktrace: { frames } } : {}),
        },
      ],
    },
  };
}

const browserBudget = { minuteStart: 0, minute: 0, dayStart: 0, day: 0 };

/** Whether browser reports still have room this minute and this day (not counting this one). */
function browserRoom(now: number): boolean {
  if (now - browserBudget.minuteStart >= RATE_WINDOW_MS) {
    browserBudget.minuteStart = now;
    browserBudget.minute = 0;
  }
  if (now - browserBudget.dayStart >= 24 * 60 * 60_000) {
    browserBudget.dayStart = now;
    browserBudget.day = 0;
  }
  return (
    browserBudget.minute < BROWSER_LIMITS.perMinute && browserBudget.day < BROWSER_LIMITS.perDay
  );
}

/**
 * Reports an error a browser sent us (TASK-032). The same error once per 30s, within the same 30
 * a minute as server errors — and browser reports only ever take 10 of those, and 100 a day
 * (BROWSER_LIMITS). Only a report within those limits is logged, so the public endpoint can't
 * flood the logs either (code review); it is logged even without a DSN. Never throws.
 */
export async function captureBrowserError(input: BrowserErrorInput): Promise<void> {
  try {
    const now = Date.now();
    if (!browserRoom(now)) return;
    const event = browserErrorEvent(input);
    const [exception] = event.exception.values;
    if (!admit(`browser|${exception?.type}|${exception?.value.slice(0, 200)}`, undefined, now)) {
      return;
    }
    browserBudget.minute += 1;
    browserBudget.day += 1;
    // Never the message: it may quote anything.
    log.warn(
      {
        kind: event.tags.kind,
        type: exception?.type,
        path: event.tags.path,
        browser: event.tags.browser,
      },
      'Browser error reported',
    );
    if (!target()) return;
    await dispatch(() => send('event', event));
  } catch {
    // As above.
  }
}

/** Reports a notable event that isn't an error, e.g. an accrual catch-up. Never throws. */
export async function captureMessage(
  message: string,
  level: 'warning' | 'info',
  context: ReportContext,
): Promise<void> {
  try {
    if (!target()) return;
    const text = scrub(message);
    if (!admit(`${context.source}|message|${text.slice(0, 200)}`)) return;
    const event = { ...baseEvent(level, context), message: text };
    await dispatch(() => send('event', event));
  } catch {
    // As above.
  }
}

/**
 * The accrual job's check-in (exported for tests). Sentry creates the monitor from it — and the
 * config is sent every time, so **this code is the source of truth** for the monitor's schedule,
 * margin and thresholds: a change made in Sentry's own screens is overwritten by the next run.
 */
export function checkInPayload(status: 'ok' | 'error', durationMs: number) {
  const env = getEnv();
  return {
    check_in_id: randomUUID().replaceAll('-', ''),
    monitor_slug: ACCRUAL_MONITOR,
    status,
    duration: Math.max(0, durationMs) / 1000,
    environment: env.APP_ENV,
    release: env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local',
    monitor_config: {
      // vercel.json: daily at 00:05 UTC. Vercel Hobby fires within the hour, hence the margin.
      schedule: { type: 'crontab', value: '5 0 * * *' },
      timezone: 'UTC',
      checkin_margin: 60,
      max_runtime: 10,
      failure_issue_threshold: 1,
      recovery_threshold: 1,
    },
  };
}

/** Tells the monitor how the run went. No check-in by 01:05 UTC → Sentry alerts. Never throws. */
export async function checkIn(status: 'ok' | 'error', durationMs: number): Promise<void> {
  try {
    if (!target()) return;
    const payload = checkInPayload(status, durationMs);
    await dispatch(() => send('check_in', payload));
  } catch {
    // As above.
  }
}
