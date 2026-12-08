# AGENTS.md — LeaveTrack

Rules for every contributor — human or AI agent — working in this repository.
Read this before writing code. Deeper detail lives in `knowledge/`.

## Project

LeaveTrack replaces an email-and-spreadsheet leave process: employees submit requests and
check balances, managers approve **only their direct reports' requests**, and HR gets an
auditable, 3-year-retained decision record.

| Doc                                       | Path                                            |
| ----------------------------------------- | ----------------------------------------------- |
| Business requirements                     | `docs/brd/BRD-LeaveTrack-v1.0.md`               |
| Product requirements (user stories + ACs) | `docs/prd/PRD-LeaveTrack-v1.0.md`               |
| Architecture                              | `docs/arch-docs/ARCH-LeaveTrack-v1.0.md`        |
| ADRs                                      | `docs/arch-docs/ADR-LeaveTrack-*.md`            |
| Dev tasks                                 | `docs/dev-tasks/epic-1-leave-request-tasks.csv` |
| Design system ("Tideline")                | `knowledge/design-system.md`                    |
| Coding standards (full)                   | `knowledge/rules/coding-standards.md`           |
| Backlog (open items, by ID)               | `knowledge/backlog.md`                          |
| Retros (history per task)                 | `knowledge/retros/`                             |
| Traceability (BRD → task → tests)         | `docs/traceability.md`                          |

## Stack

- **Next.js 16** (App Router, React 19, TypeScript strict) — UI and API in one app, deployed on **Vercel**.
- **Postgres on Supabase**, reached only through the **pooled** connection (`DATABASE_URL`, port 6543) via `postgres` (postgres.js) in `lib/db/client.ts`, as the app's own role **`leavetrack_app`** — never the owner (ADR-LeaveTrack-E004).
- **Tailwind CSS v4** with Tideline tokens in `app/globals.css`. Icons: `lucide-react`.
- **zod** for validation, **pino** for logging, **Vitest** + Testing Library for tests.
- Migrations: SQL files in `supabase/migrations/`, applied with the Supabase CLI.

## Authentication (ADR-LeaveTrack-E003)

- **Sign-in is an emailed 6-digit code** through Supabase Auth, called server-side only
  (`lib/auth/supabase.ts`, `app/(auth)/login/actions.ts`). There is no browser Supabase client.
- **Sessions are opaque and live in the database.** The `lt_session` httpOnly cookie (8h) holds a
  random token; `sessions` stores only its SHA-256. `proxy.ts` and `getSession()` look it up joined
  to `users` on every request, so **the role always comes from `users`** — never from the cookie or
  the request. Sign-out (`POST /api/auth/sign-out`, a plain form post, public so an ended session
  still lands on `/login`) revokes the row.
- Accounts match on `users.email`. Never reveal whether an address has an account; never log an
  email, a code or a token — not in words, not in time: codes are sent after the response
  (`after()`), and a code for an unknown address is still checked with Supabase. Attempt limits
  are claimed atomically before Supabase is called (`claimAttempt`): per address and client, per
  client, and per address across clients (`SIGN_IN_LIMITS`, ADR-E003 amendment, TASK-027). A client
  is a keyed hash of its network address (`lib/client-key.ts`) — never store or log an IP.
- API writes are rate-limited per user (`claimApiRequest`, `lib/data/rate-limits.ts`): call it right
  after `requireApiSession()` in any new write route; over the limit → `429 RATE_LIMITED` with
  `Retry-After`. The two downloads (the audit CSV, a request's calendar file) are limited too. A new
  action needs a migration: `api_rate_limits` checks the action names. Crediting CTO
  (`POST /api/cto-credits`, TASK-046) is scoped like the queues — a manager's current direct
  reports, HR's people with no manager, never yourself — in the insert itself.
- There is no mock sign-in in any environment. Tests sign in by creating real sessions
  (`tests/support/sessions.ts`) or by faking `findSession` (`tests/support/fake-sessions.ts`).
- Callers keep using `requireSession()` / `requireRole()` / `requireApiSession()` (ADR-E001's shape).

## Non-negotiable rules

1. **Scoped visibility is enforced in SQL** (BR-02, US-03 AC3, US-04). Every manager-scoped
   query contains `WHERE users.manager_id = $currentUserId` (or an equivalent join) in the
   query itself. Never fetch broadly and filter in JS. Acting on a non-direct-report → `403`.
   People with no manager (including managers) are reviewed by HR: the HR queue is
   `users.manager_id IS NULL AND r.user_id <> $currentUserId` — never your own request.
   A manager's queue shows who else on the team is off on each request's dates (TASK-042): the same
   scope in the same query, current staff and the manager only — HR's queue has no team, so none.
   A request's own page (`/requests/<id>`, `getRequestDetails`, TASK-041) is visible to the requester,
   their manager, its decider and HR — in the query; anyone else gets the same "Request not found".
   Its calendar file (`/api/leave-requests/:id/calendar`, TASK-044) reads through the same function,
   approved requests only, and never carries the reason, an email or a decision note.
   The Calendar page's export (`/api/calendar/export`, TASK-050) is the same for a whole tab: approved
   leave from today, in that tab's scope in SQL (`getCalendarExport`), at most 500 events.
   CTO claims (TASK-047, `lib/data/cto-claims.ts`) follow the same scope and rules: decided in a locked
   transaction that also writes the claim's one credit; `guard_cto_claim` keeps decisions final.
   Decisions lock the request through that same scope (no row → `403`, whatever the reason), and the
   `guard_decision` trigger re-checks the decider and keeps decisions final. Production needs **at
   least two HR admins**: with one, that admin's own leave has no reviewer (backlog #26).
2. **No hard deletes** (BR-04). `leave_requests` uses `is_deleted`; `audit_log`, `policy_changes` and
   `cto_credits` are append-only (an expired CTO credit stops counting; it is never removed).
   Database triggers reject `DELETE`/`TRUNCATE` (and `UPDATE` on `audit_log`). Don't work around them.
   The only rows ever deleted are in `sessions`, `sign_in_attempts` and `api_rate_limits` — not
   records — by the daily prune job (`/api/jobs/prune`, `lib/data/prune.ts`, TASK-031).
   An employee withdrawing a pending request is the `cancelled` **status** (`cancelled_by`,
   `cancelled_at`), never a delete or `is_deleted` — a soft-deleted request drops out of the
   audit report (TASK-036). `guard_decision` lets only the requester cancel, and only from pending.
3. **Every decision writes an `audit_log` row** in the same transaction as the status change —
   a cancellation too (`cancelled`, by the employee).
4. **One error format**: every non-2xx API response is
   `{ "success": false, "error": { "code": "<ErrorCode>", "message": "<safe text>" } }`;
   success is `{ "success": true, "data": … }`. Use `ok()` / `fail()` from `lib/api/response.ts`.
5. **Accrual is idempotent** (US-07 AC2): the job claims the month in the `accrual_runs` ledger in the
   same transaction as the balance updates (ADR-LeaveTrack-E002, Accepted; `lib/data/accrual.ts`).
   Missed months are caught up in that same transaction, each with its own ledger row — at most
   12; more fails the run (amendment 6).
   Never write a balance's `updated_at` outside accrual — it is the "as of" date.
   HR's early run of next month (TASK-052, a showcase tool, only with `DEMO_TOOLS=true`) is the same
   `runMonthlyAccrual`, never `accrueOnce` alone; its preview shares `accrueOnce`'s rules.
6. **Leave types are independent** (US-08), and each is one of three kinds: **accrued** (Vacation,
   Sick: `tracks_balance`, `leave_balances`), **credited** (CTO, TASK-045: `credited`, its balance
   computed from `cto_credits` by `allocateCto` in `lib/utils/cto.ts` — never a `leave_balances` row;
   spending is **refused**, not warned, unless credits cover it — `assertCtoCovers`, at submit with
   pending CTO spoken for and again at approval, the person's row locked: TASK-048)
   and **untracked** (Unpaid). A decision touches only its own `leave_type_id`
   balance; Unpaid (`tracks_balance = false`) is never balance-checked and never gets a balance row —
   the `guard_balance_type` trigger rejects inserting one or moving one to Unpaid. Unpaid policies
   are allowed and ignored. Changing a type's `tracks_balance` later is not guarded (backlog #41).
   Rates are 0–5 days a month (a database check), set only through `setPolicies` (HR) or the staff
   import's defaults, and every change writes a `policy_changes` row — a permanent record
   (TASK-022). A rate applies from the next accrual; balances already accrued never change.
7. **Leavers are marked, never deleted** (TASK-020). The staff import sets `users.deactivated_at`.
   Reads of _current staff_ (sign-in and sessions, accrual, the policies page, team counts,
   headcount) filter `deactivated_at is null`; reads of _history_ (the audit report, requests in a
   queue) never do. A leaver's pending requests stay with their manager ("Left" badge); if the
   manager has left too, the import clears the leaver's `manager_id` so HR reviews them. The import
   is the only writer of `users` in the app (validated, then one locked transaction); outside it,
   only the seed and the README's first-HR-admins SQL insert users. Its leaver safety stop refuses a
   file marking more than 10% of current staff as leavers, once that is at least 5 people.

## Backend standards

- A scheduled job (Vercel Cron) checks its caller with `assertCronCaller()` (`lib/api/cron.ts`,
  `CRON_SECRET`), and is listed in `vercel.json`, `PUBLIC_PATHS` and `lib/api/routes.ts`. Sentry
  Free has one cron monitor, and accrual has it; other jobs report failures through `withErrorHandling`.
- Wrap every route handler in `withErrorHandling()` (`lib/api/handler.ts`). Throw `AppError`
  for expected failures; unexpected errors are logged and returned as `INTERNAL`.
- Validate every input with zod at the boundary. Share schemas with the UI (`lib/validation/`).
- Route handlers stay thin: `requireApiSession()` (401 envelope, never a redirect) → zod → a
  function in `lib/data/` that owns the SQL and business rules. The acting user's ID comes from the
  session only — never from the body or query string.
- Database access only through `getDb()` from `lib/db/client.ts`. Use tagged-template
  parameters (`sql\`… ${value}\``) — never string-concatenate SQL.
- Multi-statement writes run in `sql.begin(async (tx) => …)`.
- Notification emails (TASK-025, ADR-LeaveTrack-E006; CTO claims, their decisions and direct credits:
  TASK-049) are sent only from route handlers, **after**
  the data function has committed, through `lib/notifications` (`after()`, never throws). Never send
  inside a transaction; resolve recipients in SQL with the queues' rules; never email a leaver; log
  user ids, never addresses.
- Lists that grow are paged in SQL with a keyset cursor (`lib/validation/pagination.ts`, TASK-024),
  with an index matching the order; counts come from SQL too. Never load a whole list to slice,
  filter or count it in JS.
- **Times people see are Philippine time** (TASK-038): `formatDateTime` (labelled PHT) and
  `formatDate` in `lib/utils/dates.ts`; day and month boundaries use `APP_TIME_ZONE` in SQL (a
  parameter). Storage (`timestamptz`), page cursors, cron and the accrual period stay UTC.
- Log with `logger` from `lib/logger.ts` (pino). **`console.*` is a lint error.** Never log
  cookies, tokens, passwords, or email addresses (redaction is configured, don't rely on it).
- **A database outage is a 503, not a 500** (TASK-030, `lib/db/availability.ts`): `withErrorHandling`,
  `loadOrError`, `getSession()` and the proxy turn an unreachable database into
  `DatabaseUnavailableError` (Retry-After), and pages show "LeaveTrack is temporarily unavailable".
  `isDatabaseUnavailable()` matches failures to **connect**, by error code (and the paused pooler's
  message) — never a connection lost mid-query (a blip, or a write that may have committed: #59),
  never a catch-all: a real bug must stay a 500. Widen it only with a test. After an outage,
  `getDb()` fails at once for 10 s. Sentry gets one report per instance every 5 minutes, grouped
  into one issue.
- Unexpected errors reach Sentry through `captureError` (`lib/monitoring/sentry.ts`, ADR-E005) —
  already wired into `withErrorHandling`, `loadOrError` and `instrumentation.ts`, so a new route or
  page needs nothing extra. Never add request headers, cookies, bodies or user details to an event;
  the reporter scrubs strings, but don't rely on it. Reporting never throws; expected 4xx are never
  reported.
- **Browser errors** (TASK-032) go to our own `POST /api/client-errors` (`lib/monitoring/browser.ts`),
  which forwards them through the same reporter — already wired into `app/error.tsx`,
  `global-error.tsx` and the root layout (`BrowserErrorReporting`). Never add a Sentry browser SDK,
  a public DSN or another `connect-src` host; never send a query string, form values, the DOM or the
  User-Agent. Every page stays within its script budget (`PAGE_WEIGHT_BUDGET`,
  `docs/perf/TASK-032-page-weight.md`) — a new client library that breaks it is a decision.
- Server-only modules (`lib/env.ts`, `lib/db`, `lib/logger.ts`) must never be imported by a
  `'use client'` file.
- Read env through `getEnv()` (zod-validated). New variables go in `lib/env.ts` **and** `.env.example`.

## Frontend standards

- Server Components by default; add `'use client'` only for interactivity.
- **Components receive data via props** — no fetching inside presentational components. Pages
  (or Day 1 server actions) load data and pass it down. Keep prop interfaces stable.
- **Semantic tokens only** (`bg-surface`, `text-fg-muted`, `bg-primary`, …). The default Tailwind
  palette is removed on purpose; never hard-code hex/rgb/hsl in components.
- Every list/collection component handles **default, loading, empty, and error** states
  (`isLoading`, `error` props). Every interactive control has **hover, focus-visible, disabled**
  (and loading where async).
- Hand-written CSS goes in `app/globals.css` inside `@layer base` only.
- Center icons with flex or `mx-auto` — Tailwind preflight makes `<svg>` block-level.

### Accessibility (WCAG 2.2 AA)

- Semantic HTML first: `<main>`, `<nav aria-label>`, `<table>` with `<caption>`, headings in order.
- Inputs use `FormField` so label, hint, and error are wired (`aria-describedby`, `aria-invalid`).
- Icon-only buttons use `IconButton` (label required). Decorative icons get `aria-hidden`.
- Status is never color-only — badges carry an icon and a text label.
- Text contrast ≥ 4.5:1, UI/borders ≥ 3:1. Token pairs in `knowledge/design-system.md` are verified;
  check any new pairing.

### Responsive (BR-05, US-06)

- Mobile-first. Must work from **320px**; verify at 320 / 375 / 768 / 1024 / 1440. The e2e suite
  checks every page at 320 / 375 (phones), 768 / 1280 (light and dark, axe) and 1440 (CSP);
  a new page goes in `VIEWS` (`tests/e2e/pages.spec.ts`, TASK-033).
- No horizontal page scroll. Tables use `ResponsiveTable` (stacked cards < 768px).
- Inputs are 16px (prevents iOS zoom). Touch targets ≥ 40px. The one exception: the calendar grid's
  entries (`data-target="dense"`), held to WCAG 2.5.8's 24px because the full-size list under the
  grid links to every one (TASK-041); `expectTouchTargets` allows nothing else.

## Security

- RLS is enabled with **no policies** on every table → Supabase's REST API (anon key) can read nothing.
  The app connects server-side only. Do not add permissive policies without an ADR.
- Never put secrets in `NEXT_PUBLIC_*`. `SUPABASE_ANON_KEY`, `CRON_SECRET` and `DIRECT_URL` are server/CI only.
- API is **same-origin only** — no CORS headers are emitted. Don't add `Access-Control-Allow-Origin: *`.
- Security headers (HSTS, nosniff, X-Frame-Options, referrer, permissions, COOP) live in
  `next.config.ts`. The **Content-Security-Policy is per request** (TASK-029): `proxy.ts` builds it
  with a fresh nonce (`lib/security/csp.ts`) and Next stamps the nonce on its scripts, so
  `script-src` has no `'unsafe-inline'`. Never add a CSP to `next.config.ts` (both would be
  enforced), an inline `<script>` or `on*=` attribute, or a page built ahead of time (the root
  layout calls `connection()`). A `<Script>` takes its nonce from `(await headers()).get('x-nonce')`.
  Client code must not need `eval` (zod runs `jitless` in the browser — `lib/validation/strict.ts`).
- Post-login redirects go through `safeRedirectPath()` (no open redirects).
- Route access rules live in one place: `ROUTE_ROLES` in `lib/auth/access.ts`. Pages re-check with
  `requireRole()`; API handlers re-check the session and scope in the query.
- API hardening (TASK-028, `docs/security/owasp-api-top10.md`): every route and its methods are in
  `lib/api/routes.ts` (a test checks it against the files) — a new route goes there too. The proxy
  answers other methods with 405 and refuses cross-site writes (403). Read bodies only through
  `readJson` / `readForm` (`lib/api/body.ts`) with a cap; build body schemas with `bodyObject`
  (unknown fields → 400) and give every text field a maximum. No `.unsafe()` or string-built SQL
  in app code — a lint rule catches `.unsafe()` and a template or `+` passed straight to
  `sql(…)`/`tx(…)`, not a string built earlier and passed by name, so review still matters.

## Git conventions

- Branches: `feat/TASK-011-submit-request`, `fix/…`, `chore/…`, `docs/…`.
- Commits: **Conventional Commits** (`feat:`, `fix:`, `chore:`, `docs:`, `test:`, `refactor:`), enforced by commitlint.
- Reference the task ID in the PR title/body. One task per PR.
- Pre-commit (husky + lint-staged) lints and formats staged files. Don't bypass with `--no-verify`.

## Quality gates (CI must be green to merge)

```bash
npm run lint          # ESLint (no-console, a11y, next rules)
npm run format:check  # Prettier
npm run typecheck     # tsc --noEmit (strict, noUncheckedIndexedAccess)
npm test              # Vitest (unit, no database)
npm run test:db       # Vitest against real Postgres (needs TEST_DATABASE_URL)
npm run test:e2e      # Playwright: every page at 768/1280 light+dark, then 320/375 phones; axe
                      # (needs TEST_DATABASE_URL; builds the app — CI's only build)
npm run build         # next build
```

- Deferred work (`[BACKLOG]` from `/validate` or `/code-review`) goes in `knowledge/backlog.md` with the
  next free ID — never renumber. Retros record what happened and point to those IDs.
- New logic ships with tests. Security-relevant paths (scoping, 403s, audit writes, accrual
  idempotency) need tests that prove the negative case.
- Migrations are forward-only; never edit a migration that has been applied — add a new one.
- Every migration change ships with assertions in `tests/db/` (tables, columns, FKs, guards).
- **A new table needs explicit grants to `leavetrack_app`** in its migration — the fewest that work
  (no DELETE on anything retained, no TRUNCATE). `tests/db/app-role.db.test.ts` compares the full
  grant matrix, and e2e runs the app as that role, so a missing or extra grant fails CI.
- `supabase/seed.sql` is generated from `lib/mock/fixtures.ts` — run `npm run db:seed:generate`,
  never edit it by hand (`tests/seed-sync.test.ts` fails on drift).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
