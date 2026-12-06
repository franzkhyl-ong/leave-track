# ADR-LeaveTrack-E005 — Monitoring and alerting (free-tier showcase)

**Status:** Accepted (2026-12-02, TASK-023)

## Context

Until now a production failure was visible only in Vercel's function logs, which nobody watches:
an unhandled error, a failed accrual run, or a month the accrual never ran (backlog #38, #40). The
deployment runs on free tiers with no domain (ADR-E004), and Supabase Free pauses an idle project,
so a stopped cron or a failing run is a realistic event, not a theoretical one. Logs must never
carry cookies, tokens or email addresses (AGENTS.md), and an error report is a log that leaves the
server.

## Decision

1. **Sentry, Developer plan (free):** 5k errors a month, 1 cron monitor, email alerts, 1 user.
2. **No SDK — our own reporter** (`lib/monitoring/sentry.ts`) posts to Sentry's envelope API
   (`POST https://<host>/api/<project>/envelope/`, authenticated by the DSN in the envelope header).
   - We build every event, so only listed fields are sent: exception type, message and stack frames;
     environment; release (commit); source, method and path (no query string) as tags. **Never**
     request headers, cookies, bodies, users or IPs.
   - Every string is scrubbed first (Postgres errors can quote an email, e.g. a unique violation):
     any-letter and punycode emails and `%40`-encoded ones; Bearer and Basic credentials; named
     secrets (`token=…`, `password: …`, `otp=…`); Supabase keys, JWTs, long hex, base64 and
     base64url; URLs with credentials and any Postgres URL. Text is cut first (messages 4 KB,
     paths 200 characters), so a huge attacker-supplied path can't make the patterns slow.
   - Within a request, reports are sent **after the response** (`after()`), so nobody waits on
     Sentry. Each send is bounded at 2s; failures are swallowed and logged without the DSN.
   - **Limits:** the same error (source, type, message) at most once per 30s, and at most 30
     reports a minute per instance, so an outage — or anyone hammering a failing endpoint with a
     junk cookie — can't spend the free quota. Check-ins are never limited. `SENTRY_DSN` is server-only; unset or invalid → nothing is sent (dev,
     CI, previews), and a typo never takes the app down.
   - No browser SDK: no client bundle, no CSP change.
3. **What is reported:** unexpected errors and AppErrors ≥ 500 in `withErrorHandling`, page-read
   failures in `loadOrError`, and errors nothing else catches through Next's `onRequestError`
   (`instrumentation.ts`; control-flow digests such as redirects are skipped). Expected 4xx never.
4. **Accrual monitor:** every run that passes the `CRON_SECRET` check sends a check-in (`ok` or
   `error`) to the monitor `accrual-job`, whose config travels with the check-in (crontab
   `5 0 * * *` UTC, 60-minute margin for Vercel Hobby, failure threshold 1), so Sentry creates it on
   the first run. The code is the source of truth for these settings: they're re-sent with every
   check-in, so edits in Sentry's UI are overwritten. A failed run alerts at once; no check-in by about 01:05 UTC alerts within the day.
   *Amendment (TASK-031):* the daily prune job (`/api/jobs/prune`) has **no** cron monitor. The
   Developer plan includes one (more need a paid plan's pay-as-you-go budget), and it stays on
   accrual, where a missed run matters: it changes balances. A failed prune is still reported (an
   issue and an email, through `withErrorHandling`); a missed one changes nothing, since the next
   run deletes everything that's due. A real launch on a paid plan would give it a monitor too.
5. **Missed months are caught up** by the next successful run (ADR-E002 amendment 6), and reported
   as a warning.
6. **A test error for HR** (`POST /api/ops/test-error`, a button on HR's dashboard) goes through the
   real error path with a made-up email and token, so the setup — and the scrubbing — can be checked
   (and demonstrated) end to end.
7. *Amendment (TASK-032, backlog #52):* **browser errors** are reported too — still with **no SDK**.
   The browser (`lib/monitoring/browser.ts`) sends an error's type, message, stack, the page's path
   (never its query or fragment) and Next's digest to our own `POST /api/client-errors`; the server
   scrubs it and forwards it to Sentry like any server error (`captureBrowserError`: platform
   `javascript`, `source=browser`, a coarse browser family, never the User-Agent itself). Caught by
   `app/error.tsx` and `global-error.tsx` (render errors) and by window listeners in the root layout
   (`BrowserErrorReporting`: uncaught errors, unhandled rejections). Why not the SDK, sending
   straight to Sentry: the DSN stays on the server (a public one lets anyone spend the quota), the
   CSP keeps `connect-src 'self'`, one scrubber and one set of limits cover everything, and it costs
   626 bytes instead of roughly 25 KB on every page (`docs/perf/TASK-032-page-weight.md`). The cost:
   minified stack frames, no source maps (#61), no breadcrumbs. The endpoint is public — the sign-in
   page's errors matter most — so it is same-origin only, JSON of at most 16 KB with strict fields,
   and the browser sends one error once and at most 5 a page load. On the server, the same error goes
   once per 30s, and browser reports get their own share of the 30 a minute — **at most 10 a minute
   and 100 a day per instance** (`BROWSER_LIMITS`) — so made-up reports can't crowd out server
   errors, and only a report within them is logged. Per instance: several Vercel instances each
   get that share, and forged reports can use up a day's share and hide real ones until the next
   day — a shared, per-client limit is #62. Messages and frames lose any URL's query string and
   fragment (the scrubber, for server events too).

## Consequences

- AC1 is enforced by code and tests (`tests/monitoring.test.ts`), not by a vendor setting.
- A database outage produces errors on every request; Sentry groups them into a few issues, and
  the free quota absorbs a short one (#18 would map them to 503s).
- **Not covered:** readable browser stacks (#61; browser errors themselves are reported since
  TASK-032); repeated test errors aren't rate-limited (#53;
  HR only, and Sentry groups them into one issue — it emails on a *new* issue, so resolve the
  issue in Sentry to get the email again).
- **A real launch would change:** a paid plan for more users and quota, alert routing to an on-call
  rota or a shared inbox, source maps for browser errors (#61), and
  uptime checks on `/api/health`.
