# Retro — Day 0 scaffold VALIDATE (2026-11-24)

> History of decisions, validation results and code reviews, task by task. **Open backlog items
> live in [`knowledge/backlog.md`](../backlog.md)**; the lists below point there by ID.

## Fixed during VALIDATE

| Class   | Issue                                                                             | Fix                                                      |
| ------- | --------------------------------------------------------------------------------- | -------------------------------------------------------- |
| FIX NOW | Over-balance warning shown on an empty request form when pending > balance        | Gate on `days > 0`; regression test added                |
| FIX NOW | "Available to request" showed a negative balance (`-1 day`)                       | Clamp to 0 with an "exceeds by" note                     |
| FIX NOW | Heading level skips (h1 → h3) on /balance, /approvals, /requests (filtered empty) | `sr-only` h2 section headings                            |
| FIX NOW | Audit date filters truncated at 1024px (sidebar + 4-column grid)                  | Two-column filter grid until `xl`                        |
| FIX NOW | Mono figures read poorly (`9 . 13`, double-spaced `4  days`)                      | Geist Sans + `tabular-nums`; Geist Mono no longer loaded |
| FIX NOW | CI used `supabase/setup-cli` `version: latest`                                    | Pinned to 3.3.0                                          |
| FIX NOW | No proof that every collection renders loading/empty/error                        | `tests/component-states.test.tsx` (15 cases)             |

## Backlog

Logged in [`knowledge/backlog.md`](../backlog.md): #1 ESLint 10 peer warnings · #2 Nonce-based CSP · #3 Date input locale · #4 Automated UI regression · #5 BottomNav centering · #6 Time-relative mock data · #7 Architecture sign-off · #8 Working-day rule · #9 Supabase CLI 3.3.0 vs `supabase/config.toml` · #10 graphify-out/.

## Update — TASK-010 (2026-11-24)

- The "migration verified only by a manual run" risk is **resolved**: `npm run test:db` (CI job
  `db-test`) applies all migrations to a fresh Postgres 17 database and asserts the TASK-010 ACs.
- The seed generator moved out of a scratch script into `tests/support/seed-sql.ts`;
  `tests/seed-sync.test.ts` fails on drift.
- `accrual_runs` removed from the initial migration; it ships with TASK-017 after ADR-E002 acceptance.
- Backlog item 9 (`supabase start` with CLI 3.3.0 config) remains open.

## Backlog — TASK-010 VALIDATE (2026-11-24)

Logged in [`knowledge/backlog.md`](../backlog.md): #11 CI `db-test` job not yet run on GitHub · #12 `db:seed:generate` uses POSIX env syntax.

## Code review (2026-11-24) — after commit e774a5e

Fixed (security):

- **R1** A forged `mock-role` cookie was honoured in production. `getSession()` and `proxy.ts` now
  ignore it unless `isMockAuthEnabled()`.
- **R2** Open redirect via tab/newline in `?next=` (`/\t/evil.com` resolves to `//evil.com`).
  `safeRedirectPath` now rejects whitespace/control chars and verifies the resolved origin.
- **R3** Mock auth was on by default for unlabelled non-Vercel production builds. `APP_ENV` inference
  now fails closed (`NODE_ENV=production` means production), and staging must opt in.

Backlog:

Logged in [`knowledge/backlog.md`](../backlog.md): R4 no DB guard on status transitions · R5 app connects as the table owner · R6 seed `on conflict (id)` only · R7 no-hard-delete scan gaps · R8 `npm audit` blocks CI.

## TASK-011 decisions (product owner, 2026-11-25)

- **Notification = queue + audit (option A).** Submitting writes the request and a `submitted`
  audit row in one transaction; the approver sees it in their queue (TASK-013). No email.
- **Day counting.** Calendar days, weekends included (shift workers), with a half day allowed at the
  start (afternoon only) and/or end (morning only). Stored as the generated `leave_requests.days`
  column (migration `20261125000000`). Trade-off: Fri→Mon costs 4 days even for Mon–Fri staff;
  fixing that needs per-user work schedules (out of scope).
- **Past dates allowed** — the manager still approves or rejects every request.
- **No overlapping requests** with the requester's own pending/approved ones, to the half day → `409`.
- **No manager → HR admins review.** This includes managers and HR themselves (no `manager_id`).
- Reads stay on mock data until TASK-012/013, so a new request doesn't show on My requests yet.

## Backlog — TASK-011

Logged in [`knowledge/backlog.md`](../backlog.md): #13 TASK-013/014: HR approval path · #14 TASK-014: no self-approval · #15 TASK-012/014: use `leave_requests.days` · #16 One `next dev` per folder · #17 Request body limits / rate limiting · #18 Database unreachable → 500, not 503 · #19 Pre-submit balance warning reads mock balances.

## TASK-011 VALIDATE (2026-11-25)

- Fixed: the pre-submit warning promised "HR can approve an override" (no such feature) — now says the
  approver sees the shortfall. `LeaveRequestView.days` doc said "working days".
- Browser audit: 60 loads of `/requests/new` across 6 states (empty, range + over-balance, submitted
  with warning, single day, overlap error, validation error) × 5 widths × light/dark — 0 overflow,
  contrast, labelling or heading issues. A morning booked next to a range that starts that afternoon
  correctly did _not_ conflict.

## Code review — TASK-011 (2026-11-26, after commit ec55d8d)

No critical/high findings. Fixed (low):

- **C1** A signed-in user with no `users` row got 401 and "Your session has ended. Sign in again" —
  advice that can't work. Now `403 FORBIDDEN` with the server's message ("…Contact HR").
- **C2** After a successful submit the form reset to its `defaultValues`, so prefilled dates came back
  and a second click would 409 against the new request. Now it clears dates/half days/reason.
- **C3** The requester lock used `FOR UPDATE`, which also blocks concurrent FK inserts that reference
  the user (FOR KEY SHARE). Now `FOR NO KEY UPDATE`; a DB test proves an open FK insert no longer
  blocks a submission, and the race test still proves submissions serialise.

## TASK-012 decisions (product owner, 2026-11-26)

- **No database → error state**, never a fallback to mock numbers (`loadOrError`).
- **"As of the last accrual"** = each balance row's `updated_at` (shown per card; the page header shows
  the newest). TASK-017's ledger makes that the accrual time.
- **All "my data" moved to Postgres:** balance, My requests, Request leave, and the dashboard's own
  panels. `GET /api/leave-requests?scope=mine` returns `{ requests, balances }`; other scopes → 400.
- **No balance row for a tracked type → 0 days** (no as-of date).

## Backlog — TASK-012

Logged in [`knowledge/backlog.md`](../backlog.md): #20 Dashboard mixes real and mock data · #21 "0 days" vs "no policy" · #22 My requests has no pagination.

## TASK-012 VALIDATE (2026-11-26)

- AC1/AC2 pass (DB tests, live API, browser). No BLOCKER/FIX NOW issues.
- Browser audit: 120 loads across all pages on real data + 80 loads of the four "my data" pages with no
  database (error alerts present everywhere) × 5 widths × light/dark — 0 issues.
- Mutation check: removing the user filter (both reads), the soft-delete exclusion, the pending-only
  rule, or "0 not null" each fails a specific DB test.

## Code review — TASK-012 (2026-11-26)

No findings. Minor notes, logged as backlog:

Logged in [`knowledge/backlog.md`](../backlog.md): #23 Leave-type display order relies on seeded IDs · #24 My requests tab counts show 0 when the load fails · #25 `getMyRequests({ limit: 0 })` returns everything.

## TASK-013 decisions (product owner, 2026-11-26)

- **HR queue included:** HR reviews people with no manager (including managers), never their own request.
  `/approvals` and the nav item are open to `hr_admin`.
- **"Decided" = requests this approver decided** (`decided_by`), so history follows the decider across
  org-chart changes.
- **Manager dashboard tiles and the nav badge read Postgres.** The badge falls back to none if the
  database is missing or down — the layout never fails.
- **API:** `GET /api/leave-requests?scope=team[&view=pending|decided]` → `{ requests }`; employees get 403.

## Backlog — TASK-013

Logged in [`knowledge/backlog.md`](../backlog.md): #26 Sole HR admin's own leave has no reviewer · #27 HR dashboard "Pending requests" tile is mock.

## TASK-013 VALIDATE (2026-11-26)

- AC1/AC2 pass (DB tests, live API, browser). No BLOCKER/FIX NOW issues.
- Fixed during APPLY: HR's empty queue said "from your direct reports" — `ApprovalQueue` now takes
  `emptyPendingDescription`.
- Browser: 120-load regression on real data; 60 loads of approvals/dashboard (manager + HR, both tabs);
  a populated HR queue (a manager's request routed to HR, absent from the manager's own queue); 80
  no-database loads for manager + HR — all with error alerts, none crashed. 0 issues across 5 widths ×
  light/dark.
- Mutation check: removing the manager filter, HR's `manager_id is null`, HR's not-own-request rule,
  `decided_by`, `not is_deleted`, the employee guard, or the on-leave scope each fails a DB test.

## Code review — TASK-013 (2026-11-26)

No findings. Minor notes, logged as backlog:

Logged in [`knowledge/backlog.md`](../backlog.md): #28 Approvals tab counts show 0 when the load fails · #29 Approvals page counts pending twice · #30 DB down slows every manager/HR page.

## TASK-014 decisions (product owner, 2026-11-26)

- **Over-balance approvals are allowed**; the card shows the shortfall first and the balance goes negative.
- **Decisions never change `leave_balances.updated_at`** ("as of the last accrual"). A tracked type with
  no balance row gets one at 0 − days with `updated_at = null` (migration `20261126000000`).
- **#26 stays open, documented:** production needs at least two HR admins; no self-approval.
- **R5 (non-owner DB role) deferred to Day 1 DB setup**; the R4 `guard_decision` trigger ships now.
- **"The employee is notified" = in-app:** the status, decider and reason on My requests and the
  dashboard, plus the audit row. `leave_request.decided` is the log hook for email later (#31).
- **Status codes:** unknown / out-of-scope / deleted / own request → 403 (the same answer, no existence
  leak) · already decided → 409 · bad id or body → 400.

## TASK-014 VALIDATE (2026-11-26)

- AC1/AC2/AC3 pass (DB tests, live API, browser). Closed #13, #14, #15, R4 (see the backlog's Resolved).
- Fixed during VALIDATE (FIX NOW): after approving or rejecting, the card left the queue and keyboard
  focus fell to `<body>`. Focus now moves to the decision notice; the next Tab reaches the next request.
- Browser: 120-load regression on real data; the pending queue with the shortfall warning and the
  decided tab (read-only, 0 buttons) × 5 widths × light/dark — 0 issues. Flows: approve (balance
  9.75 → 6.75, "as of" unchanged, badge and tab counts update), reject through the dialog (empty reason
  blocked), a 409 when another session decided first (notice, queue refreshed), HR approving a manager's
  request. No database: decision API 503, approvals error alert.
- Mutation check: 14 guards (scope, HR's not-own rule, pending check, lock, sibling type, Unpaid,
  `updated_at`, audit row, rejection reason, soft delete, three trigger branches, nullable `updated_at`)
  plus the focus fix — each fails a specific test.

## Backlog — TASK-014

Logged in [`knowledge/backlog.md`](../backlog.md): #31 Real notifications · #32 Reject dialog focuses its
first button, not the reason field. Closed: #13, #14, #15, R4. Moved: R5 to Security (Day 1), #26 to
Decisions.

## Code review — TASK-014 (2026-11-27, after commit ad78669)

No critical/high findings. Fixed (low):

- The decision notice was announced twice: an `aria-live` wrapper around an `Alert` that also had
  `role="status"`. `Alert` takes `live={false}`; the persistent wrapper is the one live region.
- A non-JSON reply (e.g. a proxy's 502 page) showed "We couldn't reach LeaveTrack". Network failures
  and unreadable replies are now separate messages.
- The success notice was skipped if the request wasn't in the list. That can't happen today (the
  handler keeps the list from the click); the fallback "Request approved." now covers it anyway.

Logged in [`knowledge/backlog.md`](../backlog.md): #33 Two sources of a user's role (trigger vs session).

## TASK-015 decisions (product owner, 2026-11-27)

- **One event log** for the page and `GET /api/audit/:userId`: each submitted / approved / rejected row,
  with who and when, carries its request's status, `decided_by`, decider and `decided_at` (US-05 AC1).
- **The page** queries `lib/data` directly (All employees or one, plus dates); the API is per employee
  (unknown → 404, bad ID → 400, not HR → 403).
- **Newest 500**, with "Showing the newest 500 of N — narrow by employee or dates" (paging: #22).
- **Dates are UTC calendar days**, both ends included; the filter hint says so.
- **AC2 shown in the UI:** "N deleted requests are kept on record but left out of this report."
- **#27 and #21 done here:** the HR dashboard panel and the policies page read Postgres; no page reads
  mock data. `lib/mock` keeps only the fixtures and the mock sign-in user.
- **"By (current role)"** — the role is today's; recording it at the time is #34.

## TASK-015 VALIDATE (2026-11-27)

- AC1/AC2 pass (DB tests, live API, browser). Closed #21, #27 (see the backlog's Resolved).
- Browser: 120-load regression on real data (0 issues; HR tiles match the seed: 5 pending across all
  teams, 15 audit records, 2 decided this month). Audit report states — all employees, one employee
  with a retained deletion, an invalid date range (error alert), and a capped report (600 extra rows
  staged: "Showing the newest 500 of 615") — plus policies and the HR dashboard × 5 widths ×
  light/dark: 0 issues. No database: audit API 503; audit, policies and the HR panel show error
  alerts.
- Mutation check: 10 guards (soft-delete exclusion, employee filter, inclusive end date, UTC bounds,
  cap, retained count, org stats, "no policy" ≠ 0, the API's HR guard and 404) — each fails a
  specific test.

## Backlog — TASK-015

Logged in [`knowledge/backlog.md`](../backlog.md): #34 Actor's role at the time · #35 "Your" in
org-wide error messages. Closed: #21, #27.

## Code review — TASK-015 (2026-11-27, after commit f037cbd)

No critical/high findings. Fixed (low): `z.iso.date()` accepts year `0000`, which Postgres's `date`
rejects, so `?from=0000-01-01` returned 500 instead of 400. The same gap was in the leave-request
start/end dates (a 500 on submit). Both now use `isoDate()` (`lib/validation/iso-date.ts`), which
requires year 0001 or later; tests cover the schemas, both APIs, and the earliest date in Postgres.

## TASK-016 decisions (product owner, 2026-11-27)

- **Fix the measured gaps, not a redesign:** at 320/375px the submit form and balance page already
  had no horizontal scroll and no desktop-only layout; the gaps were touch targets under 40px
  (request/approval tabs, the dashboard's card links, the logo) and the off-centre **New** tab.
- **Employees get a Menu tab** (#5): their bottom nav had four tabs, so **New** sat off centre; the
  fifth tab opens the existing drawer. Managers and HR keep their five tabs.
- **Native date inputs stay** (#3): the device's own picker on phones; displayed dates stay en-GB.
- **A failed submit focuses the first invalid field**, so on a phone it scrolls into view and its
  error is announced.
- **Mobile e2e in CI** (part of #4): Playwright + axe on a 375px iPhone profile and a 320px phone,
  covering the submit form, balance, dashboard and My requests.

## TASK-016 VALIDATE (2026-11-27)

- AC1/AC2 pass: e2e on both phone sizes (submit works at 375/320 with no horizontal scroll; balance
  is one column of cards, no table) plus a browser audit of the production build.
- Browser audit: 170 loads — every page × employee/manager/HR (plus `/login`) × 320/375/768/1024/1440
  × light/dark, with axe (WCAG 2.2 AA), horizontal scroll, 16px inputs, touch targets, console
  errors, the drawer (opens, focus inside, Escape closes, focus returns) and the form's error state.
  Final run: 0 issues. `/policies` has no controls in `main` to measure (read-only table).
- Found and fixed:
  - The drawer's **Sign out** was 32px on phones. The drawer is how an employee reaches everything
    else, and the e2e only measured with it closed. The e2e now measures with the drawer open (it
    failed first, then passed); Sign out is 40px below `lg`.
  - **Request/approval tabs were 32px at 768px.** Tablets use the touch layout (top bar, drawer,
    bottom nav) up to 1024px, so the tabs now switch to 32px at `lg`, not `md`. From 1024px the
    32px controls are pointer-sized and meet WCAG 2.2's 24px minimum.
- Mutation check: 6 changes (no Menu tab, 32px tabs, small dashboard links, small logo, no focus
  move, a 360px-wide form at 320px) — each fails the e2e.
- Not checked here: a real phone. The audit emulates iPhone-sized Chromium; Safari's date picker and
  safe-area insets need a device.

## Backlog — TASK-016

Closed: #3, #5 (see the backlog's Resolved). #4 is partly done (four pages on phones in CI). Nothing
new logged.

## Code review — TASK-016 (2026-11-27, after commit be64837)

No critical/high findings. Fixed (low):

- **An open drawer could leave the page inert from 1024px.** The drawer lives in the top bar,
  which is hidden from `lg`, but a `showModal()` dialog keeps the page inert even when it isn't
  rendered. A tablet rotating (or a window widening) with the drawer open left nothing to click and
  no way to close it. The top bar now closes the drawer when the `lg` media query matches; an e2e
  test opens it at phone width, widens past 1024px and clicks the sidebar (it failed first).
- **A CI retry of the submit test hit a 409.** The database is reset once per run, so a retry
  resubmitted the first attempt's dates and failed on the overlap, hiding the real error. Dates now
  move a week per retry (checked by forcing a failure after submit: both attempts fail on it).

Logged in [`knowledge/backlog.md`](../backlog.md): #36 CI builds the app twice.

## TASK-017 decisions (product owner, 2026-11-27)

- **ADR-E002 accepted** (#7), with amendments: upsert, so a policy with no balance row still accrues;
  the ledger records `ran_at` and `balances_updated`. A1–A5 accepted as they stand.
- **GET for Vercel Cron** (the only method it sends) and **POST for a manual re-run**, both behind
  `Authorization: Bearer $CRON_SECRET`. No secret → 503 everywhere (fail closed).
- **Daily at 00:05 UTC**: only the first successful run of a month accrues, so a failed 1st heals
  the next day.
- **Current month only**: a missed month is reported, not caught up (#38).
- **"As of" = the run time** (`updated_at = now()`).
- **The seed counts November 2026 as accrued**, matching `LAST_ACCRUAL_AT`.
- **A repeat run is a 200** with `accrued: false`; no HR "run now" button.

## TASK-017 VALIDATE (2026-11-27)

- AC1/AC2 pass against real Postgres (`tests/db/accrual.db.test.ts`). The ledger walks forward
  month by month: December adds exactly 1.25 Vacation / 0.83 Sick per policy (Maya 3 → 4.25) and
  nothing else; three more December runs change nothing; a skipped month is reported and adds one
  month, not two; a forced overflow rolls everything back and leaves the month unclaimed.
- Live, on a production build: no token, a wrong token, an HR cookie and `/api/jobs/other` → 401;
  GET and POST with the secret → 200, `accrued: false` (the seeded November). No token in the logs.
- Mutation check: 14 changes (claim ignored, Unpaid accrued, UPDATE-only, as-of not moved, doubled
  amount, ledger count, missed month, local-time period, check-then-insert, no seeded November, no
  secret, prefix token match, cookie accepted, all of `/api/jobs` public) — each fails a test.
- Found and fixed: the race test ran its two jobs with `Promise.all`, which in practice ran them
  one after the other, so the check-then-insert mutation passed. Both runs now queue on a ledger
  lock until Postgres shows them waiting; the mutation fails, and the test passed 5 runs in a row.
  Pattern: `knowledge/patterns/implement-and-test.md` step 8c.

## Backlog — TASK-017

Logged in [`knowledge/backlog.md`](../backlog.md): #38 Missed accrual months aren’t caught up · #39 Set
`CRON_SECRET` before the first production deploy.
Closed: #7.

## Code review — TASK-017 (2026-11-27, after commit 0fdd150)

No critical/high findings: no path accrues a month twice or claims one without accruing it. Fixed
(low):

- **The race test's wait loop had no limit.** If the runs never blocked, it spun until Vitest's
  timeout with the lock still held, and dropping the database could hang. It now fails after 5s
  ("Only N of 2 runs reached the ledger lock") and always releases the lock. Checked by swapping in a
  lock that doesn't block: it failed in 5s and left no test database behind.
- **`ran_at` was described as the commit time;** it's the transaction start (the same `now()` as
  the balances' `updated_at`). Comment only — the migration hasn't been applied anywhere but test
  databases.
- **ADR-E002's sample SQL was stale.** It's marked as superseded in part, and amendment 5 now says the
  period comes from the application clock (UTC), not the database's `now()`.

Kept as is: the 503 "not configured" answer comes before the token check, so a caller can tell
whether `CRON_SECRET` is set — a deliberate fail-closed choice with negligible impact.

Logged in [`knowledge/backlog.md`](../backlog.md): #40 One bad balance blocks the month for everyone.

## TASK-018 decisions (product owner, 2026-11-27)

- **Tests plus a database backstop:** `guard_balance_type` rejects any `leave_balances` row for a type
  that doesn't track a balance (Unpaid), the way `guard_decision` backs the decision rules.
- **Unpaid policies stay allowed:** accrual ignores them; the policies page shows "Not tracked".
- **AC1 proved as a matrix:** Vacation and Sick × manager and HR deciders, plus a Sick half day —
  every other balance in the database unchanged.
- **AC2 proved in the data layer and over HTTP;** no new e2e case.
- **No application code changes:** decisions, submit and accrual already followed the rule.

## TASK-018 VALIDATE (2026-11-27)

- AC1/AC2 pass against real Postgres: approving Vacation or Sick (by a manager or by HR, and a Sick
  half day) moves only that balance — every other row in the database is unchanged; a month of
  Unpaid submits with no warning and no balance write, even with an overdrawn Vacation and a stray
  Unpaid policy, and doesn't count against Vacation's warning. Over HTTP: 201, warning null.
- Mutation check: 9 changes — a decision writing a sibling type; an Unpaid decision writing a
  balance and accrual ignoring `tracks_balance` (each with the trigger on and off); a warning on
  Unpaid; pending Unpaid counted against Vacation; the trigger removed; the trigger on insert only —
  each fails a test. Pattern: `knowledge/patterns/implement-and-test.md` step 8d.
- The new migration applies on a seeded database (e2e reset) and every write path still works:
  122 DB tests, 20 e2e.

## Backlog — TASK-018

Logged in [`knowledge/backlog.md`](../backlog.md): #41 Changing `leave_types.tracks_balance` isn't
guarded. Closed: none.

## Code review — TASK-018 (2026-11-27, after commit 020a9a1)

No correctness defect in the trigger or migration: insert, upsert, COPY and type changes all go
through it; `search_path` is hardened; the cost is one lookup per row. Fixed (low):

- **The docs promised more than the trigger enforces.** It checks balance rows when they are
  inserted or moved, not the `tracks_balance` flag: flipping the flag later leaves rows in place.
  AGENTS.md rule 6 and coding-standards now say so and point to #41.
- **The HTTP test's "warning null" proved nothing** — the data layer is mocked to return it. Dropped;
  the test now says it only proves the route adds no balance check, and points to the DB test.
- **The AC2 DB test changed Grace's balance and policies for later tests in the file.** It now
  creates its own user. Re-checked: it still catches a warning on Unpaid and pending Unpaid counted
  against Vacation.

Kept: the matrix's explicit "no Unpaid row" check — redundant with the full snapshot, but it states
AC2 where a reader looks for it.

## TASK-019 decisions (product owner, 2026-11-28) — ADR-LeaveTrack-E003

- **Emailed 6-digit code through Supabase Auth** (no passwords; works for phone-only staff).
- **Opaque database session**: the cookie holds a random token, `sessions` its hash; every request
  reads the user and role from `users` (closes #33). Sign-out revokes the row.
- **Match on `users.email`**, and never reveal whether an address has an account.
- **Tests create real sessions** (or fake the lookup); local development uses `supabase start` with
  Mailpit for the codes. No real Supabase in CI.
- **The mock is gone everywhere**: no role picker, no `mock-role` cookie, no `ENABLE_MOCK_AUTH`.
- **Attempt limits**: 3 code requests and 5 wrong codes per email per 15 minutes.

## TASK-019 VALIDATE (2026-11-28)

- AC1–AC4 pass. A **real sign-in on local Supabase** (CLI 3.3.0, codes read from Mailpit): a
  signed-out visit goes to `/login?next=…`; a known email gets a code email, a wrong code is
  refused, the right one lands on the next path with an httpOnly/Lax 43-character cookie; a used
  code is refused in a fresh browser; an unknown email gets the same notice and no email; HR reaches
  `/audit`, an employee is sent to `/forbidden`. Sign-out at 375px (through the drawer) and 1280px
  revokes the session: replaying the old cookie gets `/login` and API 401.
- The sign-in page, both steps and their errors × 5 widths × light/dark: 40 loads, 0 issues.
- Mutation check: 16 changes — revoked/expired sessions accepted, token hash changed, successes
  counted as failures, the proxy trusting the cookie as the role or looking up public paths, codes
  sent to unknown addresses, no send cap, no wrong-code lock, the verified email not compared,
  sign-out not revoking, a script-readable cookie, an open redirect, an email in the log, unconfigured
  sign-in allowed, any cookie as a session — each fails a test.
- Found and fixed:
  - **`supabase/config.toml` didn't load:** CLI 3.3.0 rejects `[inbucket]` (now `[local_smtp]`) and
    `enable_signup` under `[auth.email]` (now `enabled`). Checked against `supabase init` from the
    same version; the stack then started and applied every migration and the seed (closes #9).
    Pattern: `knowledge/patterns/implement-and-test.md` step 8e.
  - **Supabase's default limits** (2 emails an hour per project) stopped the third local sign-in;
    raised for local development only. Production is #42, now with the numbers.
  - **Unconfigured sign-in had no direct test** (the "not configured" mutation passed): added
    `tests/auth-supabase.test.ts`.
  - **An email-step error wiped the typed address** (React resets the form after an action): the
    action now echoes it back.

## Backlog — TASK-019

Logged in [`knowledge/backlog.md`](../backlog.md): #42 Supabase SMTP and rate limits (TASK-021) ·
#43 Prune old sessions and attempts · #44 Revoke a leaver's sessions (TASK-020). Closed: #33, #9.

## Code review — TASK-019 (2026-11-28, before the PR, after commit 01759ca)

No way found to get a session without proving control of a registered email; the token, hash,
cookie flags, `next` check and Next's server-action origin check were confirmed. Fixed:

- **Medium: the wrong-code limit wasn't race-safe.** It counted, asked Supabase, then recorded —
  parallel guesses all saw a count under 5. Now `claimAttempt` records the attempt before Supabase is
  asked, under a per-email advisory lock (the same for code requests, which also stops parallel
  email floods). A race test forces six claims to queue on a table lock; without the advisory lock
  all six got through (limit 5), with it exactly five do.
- **Medium: timing revealed registered addresses.** Sending waited for Supabase only for a
  registered address, and the code check skipped Supabase for unknown ones. The code is now sent
  after the response (`after()`), and every code is checked with Supabase.
- **Low:** a dead session cookie on `/login` is now cleared; `getSession` is cached per request
  (`React.cache`), so the layout and page share one lookup; stale mock references fixed in the
  e2e pattern, the design system, the arch summary and AGENTS.md (`SUPABASE_SERVICE_ROLE_KEY`).

Logged in [`knowledge/backlog.md`](../backlog.md): #45 Targeted sign-in lockout (per-IP limits) ·
#46 Pre-create Supabase accounts, `shouldCreateUser: false`. Kept: an unknown `intent` is treated as
a code request (harmless).

## TASK-020 decisions (product owner, 2026-11-29)

- **The file is the whole staff list**: people in it are added or updated; current staff missing
  from it become leavers. A preview comes first; nothing changes until HR confirms, and the confirm
  carries the preview's fingerprint. A file that would mark more than 10% (and at least 5) as
  leavers is refused.
- **Leavers get `users.deactivated_at`**, never deleted: their sessions are revoked (#44), they
  stop accruing and leave current-staff lists; history and queues keep them, marked "Left". A
  later file listing them brings them back.
- **A manager must be an active manager or HR admin**; a leaving manager's reports must be
  re-pointed in the same file.
- **New staff start on Vacation 1.25 / Sick 0.83**; existing policies aren't touched (TASK-022).
- **At least 2 HR admins, and no self-lockout** (#26).
- **Supabase accounts (#46) wait for TASK-021.**
- Added: a `staff_imports` record of every import, and README steps for the first two HR admins in
  an empty database.

## TASK-020 VALIDATE (2026-11-29)

- AC1–AC4 pass. Against real Postgres: a valid file adds people with new managers in one
  transaction (with default policies and a `staff_imports` record); an invalid file writes nothing
  whatever fingerprint is sent; the same file again changes nothing; re-pointing a manager moves the
  request to the new queue. A leaver can't sign in (even with a session made after leaving), stops
  accruing and leaves current-staff lists, but stays in the audit filter and the queue ("Left"); a
  returner can sign in again. A stale preview gets 409; two imports at once run one after the other.
  Over HTTP: employee and manager 403; no file, empty, over 1 MB, a bad mode → 400.
- Browser, on a fresh database: the Staff page idle / invalid / preview × 5 widths × light/dark (31
  loads, axe clean), then a real import (1 added; header 10 → 11), "Nothing to change" on the same
  file, an employee sent to `/forbidden` and 403 from the API.
- Mutation check: 18 changes (cycles, employee as manager, unknown manager, duplicates, < 2 HR,
  self-removal, the 10% stop, the fingerprint, the lock, leaver sessions kept, leavers not marked,
  `findSession` ignoring leavers, leavers accruing, leavers on the policies page, no default
  policies, an invalid file applied, managers allowed to import, no size limit) — each fails a test.
- Found and fixed:
  - **A preview showed only the first kind of problem** (a bad role stopped checking): it now
    reports every row and file error at once.
  - **`findSession`'s leaver check had no test of its own** (the import also revokes sessions):
    added a session made after leaving.
  - **The preview's `<details>` toggles were 20px** on phones; the e2e touch check didn't count
    `summary`. Both fixed (the e2e now fails with the old toggles).
  - A missing fingerprint answered with zod's technical message; now "Preview the file before
    importing it".
    Pattern: `knowledge/patterns/implement-and-test.md` step 8f.

## Backlog — TASK-020

Logged in [`knowledge/backlog.md`](../backlog.md): #47 An email change makes a new person · #48 No
database backstop for the org chart. Closed: #44. Moved: #46 to TASK-021.

## Code review — TASK-020 (2026-11-29, before the PR, after commit 6844b0a)

No critical/high findings: authorization (HR only, role read from the database), SQL parameters,
confusable emails, the fingerprint and lock, apply ordering, counts and AC3 idempotency, and the
leaver filter were confirmed. Fixed:

- **Medium: a pending request could be stranded.** A manager and a report leaving in the same file
  left the report's request pointing at a gone manager — in no queue, and not decidable by HR. The
  import now clears `manager_id` for any leaver whose manager has also left, so HR reviews them; a
  test has HR decide such a request (it fails without the fix).
- **Medium: a NUL character in a name passed the preview, then failed the import with a 500.**
  Names with control characters are now a row error.
- **Low:** row numbers now match the spreadsheet with blank lines and multi-line quoted names
  (counted from papaparse's positions); an unreadable role no longer adds "fewer than 2 HR admins",
  "your own role" or "manager is an employee" noise; a stale preview says the file _or_ the staff
  list changed; the Staff page counts staff with one query; AGENTS.md rule 7 says "the only writer
  in the app" and states the leaver floor.

Logged in [`knowledge/backlog.md`](../backlog.md): #49 Escape formula-like cells in any future
export. Kept: the leaver floor of 5 (it only matters for very small orgs).

## TASK-021 decisions (product owner, 2026-12-01) — ADR-LeaveTrack-E004

Context from the product owner: the project is a **showcase for a presentation**, not a paid
deployment — free tiers, no domain; the hypothetical staff are in the Philippines.

- **The app connects as `leavetrack_app`** (R5): owns nothing, per-table grants (no DELETE on
  retained tables, no TRUNCATE), BYPASSRLS so the no-policy RLS still blocks the REST API.
- **Supabase Free + Vercel Hobby in Singapore** (`sin1`).
- **Sign-in codes through Gmail SMTP** with an app password; demo staff on plus-addresses of one
  inbox (`docs/demo/demo-staff.csv`).
- **Preview deployments get no database.**
- **CI:** db-push shows a dry run first; `npm audit` is its own non-required job (R8). The
  "approve before db-push" gate needs a paid GitHub plan for private repos — dropped; merging a PR
  is the approval.
- **#46 deferred** (pre-created Supabase accounts).
- The dashboard work is a runbook (`docs/runbook-production.md`) the product owner follows; the
  live checks (AC1, AC2, AC4, AC5) happen in /validate on the real deployment.

## TASK-021 VALIDATE — local part (2026-12-01)

- **AC3 passes.** On Supabase's own Postgres (`supabase db reset`, CLI 3.3.0), all 8 migrations
  apply and create `leavetrack_app` with BYPASSRLS (there `postgres` isn't a superuser); the role
  signs in directly and **through Supavisor as `leavetrack_app.pooler-dev`** (the production
  username format), sees every row, and `delete from leave_requests` is refused. The whole app ran
  as the role through the pooler: health ok, a real emailed-code sign-in, HR to `/audit`, an
  employee to `/forbidden` — no "permission denied" anywhere.
- `tests/db/app-role.db.test.ts` (19) and e2e (28) run as the role. Mutation check: 6 changes (DELETE
  granted, UPDATE on `audit_log`, TRUNCATE, a missing `users` grant, no BYPASSRLS, CREATEROLE) —
  each fails a test. Pattern: `knowledge/patterns/implement-and-test.md` step 8g.
- **R8 happened live.** While the product owner set up the GitHub secrets, a new `cross-spawn`
  advisory (critical, Windows-only, via ESLint) failed `npm audit` inside the required build job of
  the old workflow — blocking the migration deploy behind it. Fixed by `npm audit fix` (lockfile
  only: 7.0.6 → 7.1.2) and by this task's separate, non-required audit job.
- Found during setup: the runbook let `SUPABASE_PROJECT_REF` go in as a secret (the workflow read a
  variable → "skipping"). The workflow now accepts either and names any missing value; runbook
  step 2 says where each goes. Supabase's new project screen (Data API options) and scoped access
  tokens were added to the runbook.
- **Still to check live** (AC1, AC2, AC4, AC5): after the merge and the runbook, on the deployed app.

## Code review — TASK-021 (2026-12-01, before the PR merge, after commit 559ac71)

No blocking findings; no missing grants (every query path in `lib/data` traced). Fixed:

- **Medium: the docs over-claimed.** "The guards hold even if the app is compromised" wasn't true for
  inserts: the role could insert a request already marked approved (guard_decision only checks
  updates). Now **column-level INSERT grants**: a leave request can only be inserted with the
  columns a submission sets (so it starts pending, undecided), and audit/import rows can't carry
  their own timestamps. Tests prove both (and fail with a table-wide INSERT). The ADR and migration
  now say exactly what holds — and that roles and managers are the import's to change, by design.
- **Low:** a run on `main` is never cancelled mid-db-push; a skipped db-push is a yellow warning
  naming the missing value; the migration re-applies the role's attributes (`nocreaterole
nocreatedb bypassrls`, verified on Supabase's Postgres) if the role pre-exists; one shared test
  password for both test suites; the runbook marks Vercel variables Sensitive and says how to
  rotate the role password; "9 migrations" corrected to 8.

## TASK-021 — first production push (2026-12-01)

The merge's db-push failed: Supabase CLI 3.x pushes to the **local** database unless given
`--remote` ("--password only applies to a linked project"). Local validation ran `db reset` on the
local stack, so the remote push command was never exercised before production. Fixed by adding
`--remote` to the dry run and the push (`fix/ci-db-push-remote`); checked against `db push --help`
for 3.3.0. Same lesson as step 8e: run the exact command, with the exact flags, that CI will run.

Then: `IPv6 is not supported on your current network`. GitHub's runners are IPv4-only and a Free
project's direct address is IPv6-only; `supabase link` didn't set up the IPv4 pooler fallback
(likely the narrowly scoped access token). Rather than widen the token, db-push now takes one
secret, `SUPABASE_DB_URL` (the **Session pooler** string, port 5432), and runs
`supabase db push --remote="$SUPABASE_DB_URL"` — no link, no access token. Tested the exact
command (`--remote=<url> --dry-run`) against the local stack first: it targets the URL and logs
only host and port.

Third try: connected through the pooler and found 8 migrations, but the real push stopped at the
CLI's confirmation prompt ("This run can't ask because stdout is not a terminal. Nothing was
changed."). Only the dry run had been tested. Added `--yes` to the push, after running the exact
command on a fresh database: all 8 applied, no seed, history recorded, a second run "up to date".

## TASK-021 VALIDATE — live (2026-12-01)

All five ACs pass on the deployed showcase (Supabase Free + Vercel Hobby, Singapore):

- **AC1:** migrations reached production only through CI — after three fixes (`--remote`, the
  Session pooler URL, `--yes`; see above), the run on `main` applied all 8; 10 tables.
- **AC2:** `/api/health` → `"environment": "production"`, `"database": "ok"`, version `1eb6aa4`.
- **AC3:** the app runs as `leavetrack_app` through the Transaction pooler (verified locally on
  Supabase's own Postgres, and live: every page and sign-in work under it).
- **AC4:** the cron ran from Vercel: "Accrual completed", December, 24 balances (12 people × 2).
- **AC5:** two HR admins (step 5), then the demo staff import: 10 added, 2 unchanged.

Found while the product owner followed the runbook (all now in it): Supabase's new project screen
(Data API options) and scoped access tokens; the project ref saved as a secret; "Deploy" is now
"Create Project"; skip Vercel's Supabase integration (it adds owner credentials to every
environment); the Node.js setting moved (and `engines` covers it); the Environment Variables page
isn't "Environments"; `/health` vs `/api/health`; a `DATABASE_URL` username with a space and the
ref pasted twice ("tenant/user … not found" — the log named the username, which found it fast).
Closed: #26, #39, #42 (showcase; a real launch is #50).

## TASK-022 decisions (product owner, 2026-12-02)

Grounded in the PRD ("HR Admin — configures leave policies") and the BRD assumption ("configured by
HR"); not an explicit user story — confirmed with the product owner before starting.

- **Edit per person** in a dialog, or **one rate for several** at once; works as cards on phones.
- **0–5 days a month**, steps of 0.01; 0 = no accrual; rates are never deleted. A database check
  backs the limit.
- **"Recent changes"** on the Policies page; every change kept in `policy_changes` (never changed or
  deleted; the app can't set its time).
- **The staff import's defaults are recorded too** (source "import").
- **Two HR admins at once:** each change carries the rate the editor showed; a moved rate → 409.
- **From the next accrual, no proration** (proration logged as #51).

## TASK-022 VALIDATE (2026-12-02)

- AC1–AC4 pass against real Postgres and in the browser: a new rate is what the next accrual adds;
  every change (and the staff import's defaults) is in `policy_changes`, which can't be changed,
  deleted, truncated or backdated; Unpaid is neither offered nor accepted; employees and managers get 403. A stale rate is a 409; a bulk save is all or nothing; two racing saves → one wins.
- The migration applies on Supabase's own Postgres (`db reset`): 3 triggers, the 5-day check, the
  six insert columns for the app role.
- Browser, running as `leavetrack_app`: the Policies page, the dialog, a validation error, a save
  and the bulk bar × 5 widths × light/dark — 40 loads, 0 issues; the other table pages at 768/1024/
  1440 × both themes — 36 loads, 0 issues.
- Mutation check: 15 changes (no stale check, Unpaid accepted, leavers accepted, no record written,
  same-value recorded, no lock, records updatable, no DB cap, the app setting `changed_at`, import
  defaults unrecorded, managers allowed, `changedBy` from the body, no validation cap, the editor
  offering Unpaid or sending a stale rate) — each fails a test.
- Found and fixed: **the page scrolled sideways at 768 and 1024px** — the checkbox and Edit button
  made the table ~75px wider than its card. Edit is icon-only in the table layout up to `xl`, and
  `ResponsiveTable` now scrolls a too-wide table inside its card, never the page (every table).
  Also: waiting on a dialog's animation must tolerate a cancelled one (a re-render rejects it).

## Backlog — TASK-022

Logged in [`knowledge/backlog.md`](../backlog.md): #51 Prorate a mid-month rate change? Closed: none.

## Code review — TASK-022 (2026-12-02, before the PR, after commit a98c519)

No critical/high findings: the lock and `expected` check, all-or-nothing writes, HR-only access,
unforgeable `changed_by`/`changed_at`, the import CTE, the migration on live data and the checkbox
were confirmed. Fixed:

- **Medium: a failed save in the Edit dialog was invisible.** The error rendered on the page behind
  a modal dialog (inert, unseen); on a 409 every retry resent the same stale rate, silently. Errors
  now show inside the dialog; a 409 refreshes the data, and the dialog reads the person's row from
  the latest props, so the "Now" rates and a retry's `expected` are current. The old component test
  passed because jsdom finds text behind a modal — the new one looks inside the dialog (and fails
  with the old behaviour).
- **Low:** the dialog sends only the types you changed (an untouched type can't 409); the bulk
  selection counts only people still on the list; the policies e2e sets a rate relative to the
  current one, so a retry still makes a change (proved with `--repeat-each=2`); a scrollable table
  region is focusable and named, so keyboard users can scroll it.

## TASK-023 decisions (product owner, 2026-12-02)

Not in the PRD or BRD: monitoring came from EPIC-2's plan (backlog #38, #40); catching up missed
months traces to BR-06 ("without manual HR intervention"). Chosen as a demo point ("full"):

1. Sentry free, reached by our own server-side reporter over its HTTP API (no SDK, no CSP change).
2. Accrual alerts through a Sentry Cron monitor (the free plan includes one), created by the first
   check-in.
3. Missed months are caught up by the next run (#38).
4. #40 stays all-or-nothing and relies on the alert.
5. Report unexpected errors and 5xx only; never expected 4xx.
6. Runbook in the README; Sentry setup in the production runbook (step 10).
7. Plus an HR "Send a test error" button, so the whole path can be shown live.

## Backlog — TASK-023

Logged in [`knowledge/backlog.md`](../backlog.md): #52 browser errors, #53 test-error rate limit.
Closed: #38, #40.

## TASK-023 VALIDATE (2026-12-02)

- AC1–AC3 pass. Proven against the **production build** (`next start`, as `leavetrack_app`) talking
  to a local stand-in for Sentry:
  - HR's test error arrives as `MonitoringTestError` with `[email]` and `Bearer [token]`. The
    event's only keys are environment, event_id, exception, level, logger, platform, release, tags,
    timestamp and transaction. No email, token, cookie, query string or client IP anywhere in what
    was received.
  - The accrual run checks in `ok` with the monitor config. A bad secret checks in nothing (401).
  - With a grant revoked, a page read (`loadOrError`), a render (`onRequestError`) and an API call
    (the proxy) each report exactly once.
- Catch-up (#38) against real Postgres: a missed month, several months, a failure (rolls back every
  month), leavers, a first run, and a repeat run.
- Mutation check: 32 deliberate breakages (scrubbing ×7, timeout, error handling, Postgres naming,
  monitor config, every reporting site, 4xx reported, control flow, duplicates, runtime, check-ins
  ×3, catch-up ×5, the HR check, the card ×2). Every one fails a test except one equivalent mutant:
  dropping captureError's DSN check changes nothing, because `send()` checks too.
- Browser: the Monitoring card with reporting on, before and after "Send a test error", at
  5 widths × light/dark: 20 loads, 0 issues.
- Found and fixed:
  - **An API call during a database outage wasn't reported.** The proxy turns a failed session
    lookup into a 503 itself. It now reports API failures; pages are reported by their render.
  - **A render failure was reported twice.** Next calls `onRequestError` twice with the same digest;
    it's now deduplicated for 30s.
  - **Postgres errors arrived as type `r4`.** The production build shortens class names; they're
    now `PostgresError` with an `sqlState` tag.
  - Stack frames' scrubbing had no test (a mutation survived); one was added.
  - Pattern 8i.

## Code review — TASK-023 (2026-12-02, before the PR, after commit 110d5b2)

No critical or high findings. Confirmed sound: events never carry Postgres details, headers or
cookies; check-ins only after the secret check; the test-error route; catch-up under concurrency
and clock skew; the dedupe Map; the card's formatting; the e2e's seeded month. Fixed:

- **Medium: an outage could spend the quota and slow requests.** A junk `lt_session` cookie on any
  API call during a database outage sent a report each time, and only renders were deduplicated.
  Every report now goes through one filter in the reporter (the same error once per 30s; at most 30
  a minute), and is sent after the response (`after()`), which also removes the ~4s of sequential
  sends on a failed accrual run.
- **Scrubbing gaps** (all verified): accented and punycode emails, `%40`, `Basic`, standard base64
  with `+/=`, named short secrets (`password: …`, `otp=…`), Supabase keys, Postgres URLs without
  a password. First attempt over-scrubbed (a generic `key:` ate words in messages, a UUID matched
  the base64 rule); the rules were narrowed and the "keeps ordinary text" test kept them honest.
- **Slow patterns on huge input:** text is cut before scrubbing (4 KB; paths 200); a 1 MB input
  takes well under 100 ms.
- **Unbounded catch-up:** at most 12 months; more fails loudly and changes nothing, and the README
  says how HR decides.
- **Monitor settings:** documented that the code is the source of truth (re-sent every check-in).
- Checked on the production build with a fake Sentry: test error, check-in, page-load and render
  errors still arrive (sent after the response); 40 outage requests with well-formed fake session
  tokens → **1** report. (Malformed cookies never reach the database: `findSession` checks the token
  shape first, so they're a plain 401.) Mutation: 11 changes to the new guards, each fails a test.

## TASK-024 decisions (product owner, 2026-12-02)

Both targets are in the originals (BRD: 800 concurrent staff; PRD: p95 < 500 ms for the balance
and request-list endpoints); paging (#22) came from TASK-012's review. All recommended:

1. A local staging-equivalent (no staging project exists): production build as `leavetrack_app`,
   800 synthetic staff and 3 years of history; plus a probe of the live site for network time.
2. "800 staff online": each user reads My requests, then pauses 5–15 s; a no-pause spike for
   information.
3. k6 2.4.0 in Docker, pinned by digest; no npm dependency.
4. Keyset pages (20 / 100), counts from SQL, a matching index; the audit report's 500 cap goes.
5. Fix what the numbers point to; anything needing paid tiers goes to the report and backlog.
6. `docs/perf/TASK-024-load-test.md`; `npm run test:load` stays local (not CI).

## TASK-024 apply notes

- The first 800-user run "failed" with 7.85% `dial: i/o timeout` — yet every request that connected
  took ≤ 102 ms. Users pausing 5–15 s outlived Node's 5 s keep-alive, so each visit opened a new
  connection, and Docker Desktop's port forwarding dropped some. The runner now starts the app with
  `--keepAliveTimeout 75000` (browsers keep their connections to Vercel's edge); errors → 0. A
  native k6 binary would have avoided Docker networking, but downloading and running one was not
  permitted here — the pinned image stays.
- Before/after on the same harness: `main` (whole history per response) p95 16 ms, 23.1 KB;
  paged p95 13 ms, 15.0 KB. The target was met before paging — paging is about history growth.
- The index barely matters at 30 requests a person (a sort of 30 rows is free); for 3,030 requests a
  page is 0.30 ms → 0.01 ms. Kept for constant-time pages; recorded as such.
- Load scripts are plain `.mjs` (run with `node`): `tests/support/test-db.ts` uses `__dirname`, which
  Node's own TypeScript loading treats as ESM and can't run; no TS loader dependency was added.
- **Bug caught by the paging tests:** walking a person's requests one per page skipped 3 of 45 —
  the ones sharing a millisecond. The cursor keeps microseconds, but `${cursor.at}::timestamptz`
  made postgres.js send it through a JS `Date` (milliseconds). Now `::text::timestamptz` in both
  queries; the My requests and audit tests fail without it. Pattern 8j.

## TASK-024 VALIDATE (2026-12-02)

- AC1 PASS: 800 staff online on a local production build as `leavetrack_app` (800 synthetic
  staff, 3 years: 24,011 requests, 47,787 audit rows) — p95 13 ms, 0 errors in 87,876 requests;
  live network from the Philippines p95 113 ms → about 130–150 ms in production (estimate, stated
  as such). AC2 PASS: My requests 20 a page, the audit report 100, keyset cursors, counts in SQL.
  AC3 PASS: `docs/perf/TASK-024-load-test.md`, `npm run test:load`, `tests/load/explain.mjs`.
- The migration applies on Supabase's own Postgres (`db reset`).
- Mutation check: 17 breakages (cursor ignored or rounded to ms, tie-break order, no extra row,
  ownership dropped, soft-deleted listed or counted, audit cursor/total/position, cursor validation
  ×2, page-size bound, the API and the audit API ignoring or not validating cursors, the pager,
  the load test's local-only guard) — each fails a test.
- Browser: paged My requests (a person with 30) and the audit report (HR, 46,851 records: "Showing
  1–100" → "101–200"), page 1 and page 2 × 5 widths × light/dark — 40 loads, 0 issues; pager links
  40px; "Newest" only on later pages.
- Added in validate: a test for the load script's local-only guard (it had none), with type
  declarations for `setup.mjs`.
- Backlog: #22 closed; #54 added (load-test a real staging project before a real launch).

## Code review — TASK-024 (2026-12-02, before the PR, after commit f3d863b)

No critical/high findings: keyset correctness (row comparison, microseconds end to end, status +
cursor, soft-deleted anchors), the audit arithmetic, `toPage`, scope and parameterisation, every
caller, the index, and the load tooling's safety were confirmed. Fixed:

- **Medium: a forged cursor with an impossible date gave a 500.** `Date.parse` rolls 30 Feb over;
  Postgres rejects it. `decodeCursor` now round-trips the date (and refuses year 0000) → a 400.
- `run.mjs` left the server running on Ctrl-C (signal handlers now stop it) and hid build output
  on failure; `assertLocal` compared IPv6 without brackets (`[::1]`); an empty page past the end
  showed "Showing 0–-1"; a stale doc comment; `package.json`'s em-dash had been rewritten as an
  escape by a script.
- Left as is: a failed tab-count read shows tabs without numbers (it is logged and reported to
  Sentry; the list itself still loads).

## TASK-025 decisions (product owner, 2026-12-02)

In the originals: PRD US-01 AC1 ("my manager is notified") and US-03 ("the employee is
notified"); BRD: managers "blindsided by approvals they never saw" (backlog #31). All recommended:

1. Gmail SMTP from the app with nodemailer 10.6.2 (Mailpit locally).
2. Sent after the response (`after()`), never throws; failures logged and reported; no retries (#55).
3. Approver = the manager, or every HR admin except the requester; never a leaver; resolved in SQL.
4. Essentials plus a link back to the app; no action buttons; HTML-escaped.
5. Only when SMTP settings exist (Vercel Production).
6. No preferences yet (#56).

TASK-024 was committed, reviewed (c4136e7) and merged first: both tasks touch
`lib/data/leave-requests.ts`, so TASK-025 branched from the new main.

## TASK-025 VALIDATE (2026-12-02)

- AC1–AC3 pass, proven on the production build through the real API into Supabase's Mailpit:
  Maya's request → Daniel only; Daniel's (no manager) → both HR admins; Priya's own → the other HR
  admin only; the rejection → Maya with its reason; the approval → Daniel; no email for either 409.
  Six emails, the right six. HTML escaped (`<b>` arrived as `&lt;b&gt;`); no address in the log.
- AC3 live: with SMTP pointed at an unroutable host, the submit answered 201 in 0.12 s, the
  request and its audit row were committed, and "Email failed — ETIMEDOUT" was logged ~10 s later.
- Found and fixed: **every email was refused locally (SMTP 553)** — the default From was
  `LeaveTrack <SMTP_USER>`, and a login that isn't an address isn't a sender. Sending now stays off
  (with one log line saying to set MAIL_FROM) unless there is a sender address; `.env.example` said
  "any user" and now says to use an address. Mailpit's SMTP is exposed on 54325
  (`smtp_port` in `[local_smtp]`, accepted by CLI 3.3.0). Pattern 8k.
- Mutation check: 17 breakages (recipient rules ×6, escaping, one-line subjects, the reason, never
  throwing, the SMTP text in logs, the timeout, the sender check, sending after the response, one
  failure stopping the rest, notifying before the save, the decision hook) — each fails a test.
- Backlog: #31 closed; #55 (outbox with retries) and #56 (preferences) added.

## Code review — TASK-025 (2026-12-02, before the PR, after commit 3ca4fbc)

No critical/high findings: AC3's never-throw chain, after-the-commit ordering, privacy (user ids and
SMTP codes only; the password never logged), the recipient SQL, escaping and one-line subjects,
and the config were confirmed. Fixed (both low):

- A request nobody active can review (e.g. the only HR admin's own — #26) was silent; it now logs
  "Nobody to notify about a new request".
- Ports other than 465 used opportunistic STARTTLS (strippable, exposing the app password); they
  now require it, except a server on this machine (Mailpit speaks plain SMTP).

## TASK-026 decisions (product owner, 2026-12-06) — EPIC-3 starts

A UI review of every page as employee, manager and HR (375/1440 px, light/dark, 38 screenshots)
plus the visible UX backlog. All recommended: track it as EPIC-3 / TASK-026
(`docs/dev-tasks/epic-3-polish-tasks.csv`); fix F1–F7; phone tabs as an equal grid; "Decided this
month" opens this month's audit report; Monitoring card without jargon; Leave policies without
Unpaid columns; the owner does the real-phone check (#37) during validate. Checked and left as is:
the Request leave panel's "0 days" (it is titled "after pending requests"), sign-in, dark mode,
desktop layouts.

## TASK-026 VALIDATE (2026-12-06)

- AC1–AC6 pass. AC7 (#37, a real phone) is the owner's, on the live site after the merge —
  previews have no database (ADR-E004), so it can't be checked on a preview.
- Browser: 13 pages as employee/manager/HR × 320/375/768/1024/1440 × light/dark — 130 loads,
  0 issues (no sideways scroll, no tab off screen, 40px controls, axe clean, no console errors).
  After-screenshots: My requests' four tabs in a 2×2 grid at 320px; the HR tile "See them in the
  audit report"; the Monitoring card without jargon; Leave policies with Vacation and Sick only.
- Mutation check: 10 breakages (dialog focus ×3, the false 0, "your" everywhere, the Sentry tag,
  scrolling tabs, the tile link, the jargon, the Unpaid column) — each fails a test.
- Backlog: #24, #28, #32, #35 closed; #37 stays open until the phone check.

## Code review — TASK-026 (2026-12-06, before the PR, after commit dae83bd)

No high/correctness findings: dialog focus order and ref stability, the tab grid's Tailwind v4
overrides and cell widths at 320px, the global focus-visible style, every loadOrError caller, the
UTC month (matches getOrgStats), the false-0 fix and the policy table were confirmed. Fixed (both
low): the policies page's phrase kept its old Sentry tag (`policy changes`); the handoff brief no
longer names the Supabase project ref.

## TASK-026 closed (2026-12-06)

Merged as PR #13 (`66ed09e`, live). AC7 / #37 checked by the owner on an iPhone 15 in Safari: date
picker, bottom nav above the home bar and Menu → Sign out worked on the old build; after the
deploy, the status tabs show as a 2×2 grid with nothing cut off, and the reject dialog behaves.
iOS opens the on-screen keyboard only when the user taps a field — the reason field's focus helps
keyboard and VoiceOver users, phone users tap it as before. TASK-026 Done; #37 closed.

## TASK-027 decisions (product owner, 2026-12-06)

All recommended: three sign-in layers (address+client 3/5, client 20/30, address ceiling 10/20 per
15 min); clients as HMACs of the network address (IPv6 /64) keyed with `CLIENT_KEY_SECRET` — no IP
stored; per-user API limits (submit 20/hour, decide 120/10 min) counted by one atomic upsert → 429
RATE_LIMITED with Retry-After; only the per-client limit says so ("from this network"), address-level
limits answer like a normal request; every limit hit is a Sentry warning without addresses.
Backlog: #45 closed; #17 stays open, narrowed to its body-size half (TASK-028) — its rate-limit
half is done here.

## TASK-027 VALIDATE (2026-12-06)

- AC1–AC4 pass. Live, on the production build against Supabase's local stack (real Supabase Auth,
  Mailpit), with networks simulated by `x-forwarded-for` per browser:
  - an attacker network asked for Maya's code and entered 6 wrong codes → the 6th was locked;
  - Maya, on her own network, then took the code from the inbox and **signed in** (AC1, AC2);
  - one network asking for codes for 21 addresses → the 21st got "from this network";
  - Sentry got "Sign-in limit reached: pair (verify)" and "client (send)" — no addresses or IPs;
  - 28 stored attempts, all with 64-hex client keys; no IP in the database or the logs.
  - 21 submissions as one user → 20 processed (each a 400: the body was `{}`), the 21st **429**
    with `Retry-After: 1772` — the limit applies before the body is read.
- The migration applies on Supabase's own Postgres; the index and the app role's grants are as
  planned.
- Mutation check: 15 breakages (per-address-only counting — #45 itself —, no client layer, no
  address ceiling, no client lock, off by one, send limits blocking codes, a leaking message, raw
  IPs, ungrouped IPv6, unreported hits, API limit off or not atomic, either route unlimited, no
  Retry-After) — each fails a test. Pattern 8l.
- Backlog: #45 closed; #17 narrowed to its body-size half (TASK-028); #57 added (a low dev-only
  advisory). After the merge: runbook step 12 (`CLIENT_KEY_SECRET`).

## Code review — TASK-027 (2026-12-06, before the PR, after commit 1e3cb27)

No critical/high findings: lock order (no deadlock), Supavisor transaction mode, the date_bin and
Retry-After maths, enumeration, spoofing on Vercel, the migration and the grants were confirmed.
(The first hand-back said "findings below" but listed none; asked again, it restated them.) Fixed:

- **Medium: the address ceiling was cheap to reach** — 10/20 from all networks meant about 4
  networks could lock an address out, and the UI then said "we've sent a code" when it hadn't.
  Ceilings raised to 30/100 (still hopeless for guessing: 100 tries in a million), the address limit
  now says so honestly (the same for every address, so no enumeration), and the ADR states the real
  trade-off (10 networks to stop codes, 20 to stop entering them).
- **Medium-low: production fell back to the repository's dev key** → reversible hashes if step 12
  was skipped. Production now keys with CRON_SECRET (already set), else a per-process random key.
- **Low:** no usable address in production → a key of its own (no shared bucket); `::ffff:` IPv4 →
  keyed as IPv4; the README says refused requests count. Already fine: limit reports are sent after
  the response (TASK-023's reporter).

## TASK-028 decisions (product owner, 2026-12-06)

All recommended: Origin / Sec-Fetch-Site check for writes in the proxy (requests with neither
header pass; the cron exempt); a body reader with a byte cap → 413; strict request bodies
(unknown fields → 400) while query strings ignore unknown parameters; every input audited for a
length limit; an ESLint rule against `.unsafe()` and string-built SQL plus an injection suite on
real Postgres; a route inventory with 405 + Allow, checked against the files; the OWASP review in
`docs/security/owasp-api-top10.md`.

## TASK-028 apply notes

- **The injection suite found a real gap:** a NUL byte in a leave or rejection reason passed
  validation and would have reached Postgres (which can't store it) as a 500. Reasons now refuse
  control characters with a 400.
- **The staff upload is the one write a cross-site form could send** (multipart, no preflight) —
  before this task only SameSite cookies stood in the way; now the Origin check does too.
- **Cancelling an over-cap body raised an uncaught error** in Node's own form encoder; the reader
  now stops and releases the stream instead of cancelling it.
- Three tests that sent `userId` / `changedBy` / `approverId` to prove they were _ignored_ now prove
  they are _refused_.
- The staff CSV's email column had no length limit; it's now ≤ 254.

## TASK-028 VALIDATE (2026-12-06)

- AC1–AC6 pass. Live, on the production build as `leavetrack_app`, with real HTTP requests:
  - a cross-site JSON write with a valid session → **403**; a cross-site multipart staff upload
    (HR) → **403**; a same-origin write → 201; no Origin (a script) → carries on to validation;
  - DELETE → **405** with `Allow: GET, POST`; an unknown `userId` in a body → **400 Unknown field**;
    a NUL in a reason → **400** (it used to reach Postgres as a 500);
  - a 40 KB chunked body (no length) → **413**; a real 5 MB body → **413 in 0.09 s**, before it was
    read; a 3 KB query string → **400**;
  - the cron with a foreign Origin still runs (exempt); every page has all 7 security headers and
    no CORS header; no server errors in the log.
- Mutation check: 17 breakages (origin check off, Sec-Fetch-Site ignored, "null" origin accepted,
  the forwarded host ignored, the cron not exempt, any method allowed, no Allow header, no query
  cap, an uncapped stream, the declared length ignored, the JSON-only check off, loose bodies, NUL
  allowed, the staff form's unknown fields, the lint rule removed, a route missing from the
  inventory, the policies cap lifted). 16 caught at once; the policies cap had no test — added, now
  caught.
- Backlog: #17 closed. The handoff brief is up to date for TASK-027/028.

## TASK-028 code review (2026-12-06)

No high or critical findings. Fixed:

- **The proxy skipped API paths that end like a file** (`/api/audit/x.png`): the static-asset
  exclusion in the matcher applied to `/api` too. Harmless today (that route re-checks HR and the
  UUID), but a future write route would have lost the origin check. `/api/:path*` is now always
  matched, tested with Next's `unstable_doesMiddlewareMatch`.
- The body-cap test now proves reading **stops** near the cap (it pulls ~17 of 1,000 chunks), not
  just that 413 is thrown.
- The route-inventory test now sees `export function` and `export { … }` methods too.
- **Docs said more than the code does:** the SQL lint rule catches the direct forms only (a string
  built earlier and passed by name isn't caught), API7 is proven by review rather than a test, and
  a policy change's `userId` is the employee being changed, legitimately in the body. Reworded;
  `Allow` before sign-in noted as accepted.
- Mutation-checked: removing the matcher entry, and adding a function-style `DELETE`, each fail a test.

## TASK-029 decisions (product owner, 2026-12-06)

All recommended: `style-src` keeps `'unsafe-inline'` (nonce-only styles → #58); the CSP is enforced
at once, not report-only (there is no report endpoint, and the e2e sweep checks every page); API
responses get their own `default-src 'none'`; the proxy keeps running on prefetches (they need the
session check).

## TASK-029 apply notes

- The CSP moved from `next.config.ts` to `proxy.ts`: a fresh 128-bit nonce per page request,
  handed to Next on the request so it stamps it on its scripts (13 of 13 on /login).
- **Two pages were built ahead of time** (`/` and the not-found page), so they could never carry a
  nonce — the backlog's "all pages are dynamic" was out of date. The root layout now calls
  `connection()`; every route is ƒ.
- **The e2e sweep found a real violation:** `/requests/new` tried `eval`. It was zod 4 probing once
  for `new Function` to compile faster validators — caught and harmless, but logged as a CSP
  violation on every page with a form. zod runs `jitless` in the browser now (its own documented
  fix); the server keeps the compiled validators.

## TASK-029 VALIDATE (2026-12-06)

- AC1–AC3 pass. Production build: `script-src 'self' 'nonce-…' 'strict-dynamic'`, no
  `'unsafe-inline'`; all 13 of Next's scripts on /login carry the request's nonce, a new one each
  request; the API sends `default-src 'none'`; every route is ƒ except icon.svg. The e2e sweep (every
  page for every role, signed out, forbidden and not-found, at 320/375/1440 in light and dark) logs
  no CSP violation and every page hydrates; a script injected into the server's real HTML, and an
  `onerror` handler added to the DOM, never run. The dev server works too (pages hydrate, no
  violations).
- Mutation check: 10 breakages. 9 caught (`'unsafe-inline'` back, the nonce dropped, a reused
  nonce, the API given the page policy, no CSP on redirects, a CSP back in next.config, and in the
  browser: inline allowed, pages built ahead of time, zod's eval probe back). **Not caught: dropping
  the CSP request header** — because it changes nothing: Next 16 also reads the nonce from the
  proxy's response header (verified: all scripts still carry it). The request header stays, as
  Next's guide documents it, so we don't depend on the undocumented path.
- Backlog: #2 closed; #58 added (nonce-only styles). Pattern 8m added.
- Flaky e2e during validation was the machine, not the code: a repeat run's one failure lined up
  with macOS "Thermal Emergency Sleep" (`pmset -g log`); a clean full run (50/50) preceded the commit.

## TASK-029 code review (2026-12-06)

No defects found; three low findings, all fixed:

- **The sweep only loaded pages.** A new e2e test submits an invalid form (zod in the browser),
  makes a client-side navigation (checked to stay in the same document) and opens the reject
  dialog — no CSP violation in any.
- **Untested response paths:** the sign-in page dropping an ended session and the database-down
  page now assert their policy; an API 503 gets the JSON one. A client-sent `x-nonce` or CSP
  request header is overwritten (tested).
- `lib/security/csp.ts` notes that files outside the matcher get no CSP, so a user-supplied file
  (SVG) must never be served from there.

## TASK-030 decisions (product owner, 2026-12-06)

All recommended: outages are recognised **by error code**, never a catch-all (a real bug stays a
500); after one, each instance fails fast for 10 s and the connect timeout drops to 3 s; pages are
rewritten by the proxy to `/unavailable` (the layout falls back to the same page if the database
drops later); "not configured" and "temporarily unavailable" stay separate messages; Sentry gets
one grouped report per outage (5-minute window, one fingerprint). The owner paused the real
Supabase project to see what the app actually receives.

## TASK-030 apply notes

- **A paused project doesn't refuse connections** — the pooler answers, with `XX000` (Postgres's
  generic "internal error"), severity FATAL, and "(ENOTFOUND) tenant/user leavetrack_app.<ref> not
  found" (production log, 2026-12-06). Matching `XX000` alone would have turned real bugs into
  503s, so only that message counts. The runbook's "tenant or user not found" row said "wrong
  username" — it now says "paused, if it worked before" first.
- The same error carries only `severity_local`, so Sentry named it by its minified class ("uH");
  the reporter now names it PostgresError, and scrubs the role and project ref from it.
- Before: a paused project gave every signed-in page the generic "Something went wrong" after
  stacked 5 s connection attempts (proxy, then the layout), and API writes a 500.
- **The proxy can't set the outage page's status:** Next 16 ignores a rewrite's status code
  (`resolve-routes.js`), so `/unavailable` answers 200 with `Retry-After`. Machines read the API's
  and `/api/health`'s 503s; people read the page.
- Tests run the real driver against a closed port, a silent server (CONNECT_TIMEOUT) and a fake
  pooler that answers exactly as production did; e2e runs a second server from the same build
  whose database is a closed port.

## TASK-030 VALIDATE (2026-12-06)

- AC1–AC3 pass. The production build against a fake paused pooler (the exact production reply) and
  a fake Sentry: every signed-in page showed "LeaveTrack is temporarily unavailable" in 5–37 ms,
  keeping its address; the API answered 503 with Retry-After 30; /login still rendered; **107
  requests sent one Sentry event** — grouped, named PostgresError, sqlState XX000, without the role
  or project ref. "Restored": 503 for the rest of the 10 s window, then healthy on its own.
- Mutation check: 18 breakages. 16 caught at first; **2 missed and fixed with tests**: the
  AggregateError branch (on this Mac `localhost` refuses with a plain error, so the real-driver test
  never reached it) and the 3 s connect timeout (a setting nothing asserted). Now 18 of 18.
- The graph put `lib/data/rate-limits.ts` beside the outage code: it reaches the database through
  `getDb()`, so it fails fast with the same 503 — shared imports, no change needed.
- Backlog: #18 and #30 closed. Pattern 8n added. e2e 58/58, unit 529, DB 229.

## TASK-030 code review (2026-12-06)

Two real misclassifications, fixed; outages now mean **failures to connect** only:

- **`08P01` (protocol violation) counted as an outage** — the pattern took all of class 08. It's a
  bug: it would have shown "temporarily unavailable" and blacked out the instance for 10 s. The
  SQLSTATEs are now an explicit list (08001, 08004, 57P03, 53300); 08P01 has a negative test.
- **A connection lost mid-query counted too** (ECONNRESET, CONNECTION_CLOSED, 08006, 57P01…): one
  blip on a healthy database would black out an instance, and on a write the commit may already
  have happened, so "503, try again" invites a duplicate. These are 500s again; a real outage still
  shows on the next connection attempt (the pooler's error, a refusal or a timeout). The underlying
  duplicate risk isn't new — backlog #59 (idempotency keys).
- Docs said "one report per outage"; it's one per instance every 5 minutes, grouped into one
  Sentry issue. Reworded.
- Accepted: the window isn't cleared early on recovery (up to 10 s to recover), and a report is
  claimed before it's sent (a failed send isn't retried for 5 minutes — as for every error since
  TASK-023).

## TASK-031 decisions (product owner, 2026-12-06)

All recommended: a separate daily cron (`/api/jobs/prune`, 18:00 UTC, 02:00 in Manila — Vercel
Hobby allows 100 crons, daily) rather than piggybacking on accrual's call; `api_rate_limits` pruned
too (its migration already promised it); no migration and no new index; one transaction, counts
only. pg_cron was considered and rejected: it would run as the owner (around ADR-E004's app role)
and can't report to Sentry.

## TASK-031 apply notes

- **Discovered during apply: Sentry Free has one cron monitor** (more need a paid plan's
  pay-as-you-go budget; ADR-E005 already said "1 cron monitor"). The plan's `prune-job` monitor
  wouldn't have worked. The owner chose **errors only**: a failed prune reaches Sentry through
  `withErrorHandling` (an issue and an email); a missed day isn't alerted, and is harmless — the
  next run deletes everything due. Accrual keeps the monitor, where a missed run changes balances.
  AC3 in the CSV now says so; ADR-E005 has an amendment. Lesson: check a free tier's limits at
  plan time, not apply time — the evaluate step checked Vercel's but not Sentry's.
- **AC2 needed no migration**: DELETE on `sessions`, `sign_in_attempts` (TASK-021) and
  `api_rate_limits` (TASK-027) was granted ahead of time. The app-role test now proves the job runs
  as the role, that DELETE is granted on exactly those three tables, and that deleting from
  balances, policies, leave types and the accrual ledger is refused too (it already covered
  requests, audit, users, imports and policy changes).
- The caller check moved from the accrual route to `lib/api/cron.ts` (`assertCronCaller`), shared
  by both jobs; accrual's messages and behaviour are unchanged.
- No index on `expires_at` / `attempted_at`: the prune scans three small tables once a day (a few
  hundred staff), while an index would cost every sign-in a write.

## TASK-031 VALIDATE (2026-12-06)

- AC1–AC3 pass. The production build against real Postgres, as `leavetrack_app`: no token or a
  wrong one → 401 (logged without the token); with the token, the first run deleted exactly the
  old rows (2 sessions, 1 attempt, 1 window) and kept a live session, a 5-minute-old attempt and
  every record (audit and request counts unchanged); a second run deleted nothing; a cross-site
  POST with the token works (origin-exempt, like accrual); PUT → 405; the response is `no-store`
  with the API's `default-src 'none'` CSP.
- Mutation check: 21 breakages, 20 caught. **Missed: removing the cron from `vercel.json`** —
  nothing read it. `api-routes.test.ts` now pins both schedules, checks every cron path is a
  listed, public, origin-exempt GET route, and that accrual's Sentry monitor expects the run when
  Vercel sends it. 4 more `vercel.json` breakages, all caught.
- Not tested: that the three deletes are atomic (one `sql.begin`) — by review.
- Backlog: #43 closed; #60 added (a missing prune run isn’t alerted — real launch only). Pattern 8o
  added.

## TASK-031 code review (2026-12-06)

No correctness or security defects: no live session or counted row can be pruned (cut-offs far
past the 15-minute and 60-minute windows; claims take advisory locks, the prune none), the shared
cron check is unchanged in behaviour for accrual. Four small notes:

- A deleted row was declared under the test's "Kept:" comment — moved above it.
- The app-role DELETE check read `information_schema`, which only shows grants made by enabled
  roles — it now asks Postgres (`has_table_privilege`), whoever granted it.
- "Never checks in" was asserted in `afterEach` (a failure blamed the wrong phase) — now in each test.
- Accepted: the prune's filters have no leading-column index (a daily sequential scan of three
  small tables); already noted under apply.

## TASK-032 decisions (product owner, 2026-12-06)

All recommended: browser errors go to **our own endpoint** (`POST /api/client-errors`), which
forwards them through the server reporter — not Sentry's browser SDK. One scrubber and one set of
limits for everything, the DSN stays on the server, the CSP keeps `connect-src 'self'`, and a few
hundred bytes instead of ~25 KB a page; the cost is minified stacks (#61). Anyone may report (the
sign-in page's errors matter most), with the endpoint's caps. A script budget per page: main's
size plus 2 KB, enforced in e2e.

## TASK-032 apply notes

- **`instrumentation-client.ts` broke the budget.** It's Next's documented place for client
  monitoring, but its presence made every page load a new 7.5 KB chunk of Next's own framework
  code — about +5 KB in total, though our code in it was 626 bytes. The listeners moved to a
  component in the root layout (`BrowserErrorReporting`); render and hydration errors are caught
  by the error boundaries anyway. Found by measuring before writing code, which is what the
  budget is for. Final: `/login` 151,018 B and `/dashboard` 156,050 B, both under main's.
- **A beacon's body is invisible to Playwright's request object** (`postDataJSON()` is null for a
  Blob); an intercepted request (`page.route`) has it. The e2e tests read reports that way.
- React 19's error boundaries swallow render errors (no window `error` event), so `error.tsx` and
  `global-error.tsx` report in an effect; the reporter sends one error object, or one type and
  message, once per page load.
- Stacks from Safari and Firefox (`fn@url:line:col`, no message line) are parsed too; browser
  frames lose the origin (`/_next/static/chunks/…`). Server stacks parse exactly as before.
- The User-Agent becomes a coarse family (`Safari mobile`) — enough to see an iPhone-only bug
  (BR-05), never the string.

## TASK-032 VALIDATE (2026-12-06)

- AC1–AC3 pass. The production build against a fake Sentry: a report with an email and a token in
  its message, a query and fragment in its path, a Safari stack and an iPhone User-Agent reached
  Sentry as `TypeError: undefined is not an object ([email], token=[token]`, path `/requests`,
  `source: browser`, `browser: Safari mobile`, two frames without the origin — nothing leaked.
  Cross-site → 403, GET → 405, an unknown field → 400, 20 KB → 413. In e2e (320 and 375 px): the
  sign-in page's uncaught error and the dashboard's unhandled rejection arrive once, path only,
  nothing typed, no CSP violation; both pages within their script budget.
- **[FIX NOW] Browser reports shared the server's 30 a minute.** The endpoint is public, so 30
  made-up reports a minute (each different) would have crowded out real server errors and spent
  the month's free quota. Browser reports now get their own share: at most 10 a minute and 100 a
  day per instance (`BROWSER_LIMITS`), counted only when sent (a duplicate costs nothing). Live:
  61 reports → 10 events. A shared, per-client limit is #62.
- Mutation check: 30 breakages; 29 caught (one by e2e only: the root layout without the watcher).
  The miss is equivalent — making server stacks read their first line changes nothing, since a
  Node stack's message line can't match the frame pattern.
- The graph kept the browser code in its own community; the only crossing is the endpoint's schema
  importing the field limits from `lib/monitoring/browser.ts` (no `window` at import time).
- Backlog: #52 closed; #61 (source maps) and #62 (shared limit) added. Pattern 8p added.

## TASK-032 code review (2026-12-06)

No high or critical findings; it confirmed the User-Agent and cookies never leave, the stack
patterns aren't ReDoS-prone, beacons pass the CSP and the same-origin guard, and no client file
imports server code. Fixed:

- **A URL quoted inside a message kept its query string** (`Failed to fetch …?name=Jane`) — only
  the page path was cut. The scrubber now strips any URL's query and fragment (server events
  too), and browser frames drop `?dpl=…` (AC3).
- **Every valid report was logged before any limit**: a script could flood the logs. Logging moved
  into the reporter, after the limits (still logged without a DSN).
- **A control character in a message turned the report into a 400**, silently: the browser now
  drops them first.
- **Noise could crowd out the error screen's report** (5 a page): one boundary report always gets
  through.
- A doc comment sat above the wrong declaration.

Accepted, documented: browser limits are per instance and forged reports can use up a day's share
(#62; the ADR now says so); the page-weight budget is absolute sizes from one build (the perf doc
says to re-measure on an upgrade).

## TASK-033 decisions (product owner, 2026-12-06)

All recommended: build once by dropping the quality job's build (the e2e job's build already gates
CI and migrations; sharing an artifact would chain the jobs and likely be slower); every page as
each role sees it — plus forbidden, not-found, the outage page, the reject dialog and one person's
audit history — at 768 and 1280 px, light and dark, with axe; keep CI no slower with Chromium's
headless shell and a read-only sweep run 4 at a time. Measured before: the e2e job (101–138 s) is
the critical path; the duplicate build was only ~13 s, off it.

## TASK-033 apply notes

- The e2e helpers moved to `tests/e2e/support.ts` unchanged; the sweep is `tests/e2e/pages.spec.ts`
  (16 views × 2 widths × 2 themes = 64 tests). Projects: `pages` (4 workers) → `mobile-375` →
  `mobile-320` (1 worker each, by `dependencies`, since both change the same data).
- **The sweep passed all 64 on its first run**, so a guard went in (the page's computed
  `color-scheme` must be the emulated one). The next run failed 4: the reject dialog measured
  "contrast 3.99" in its 150 ms fade-in. Not a colour bug — the settled colours pass; the sweep
  now waits for the dialog's animations (three runs, 64/64 each). Pattern 8q.
- No accessibility bug was found at tablet or desktop width, light or dark: TASK-026's audit had
  already covered these by hand; now CI does.
- **Two required checks were renamed** ("Lint · Typecheck · Unit tests", "Build · End-to-end
  (Playwright)"): main's branch protection must list the new names before this PR can merge.

## TASK-033 VALIDATE (2026-12-06)

- AC1 passes: all 11 rendered pages (`app/page.tsx` only redirects) are in the sweep, as each role
  sees them, plus forbidden, not-found, the outage page, the reject dialog and one person's audit
  history. AC2 passes: `next build` runs once in CI (Playwright's `webServer`, `reuseExistingServer`
  off in CI); `next.config.ts` reads no environment, so dropping the quality job's
  `APP_ENV=staging` build changes nothing. **AC3 is confirmed on the PR's CI run** — locally the
  e2e run grew 12 s for 64 more tests; the numbers go in `docs/perf/TASK-033-ci-timing.md`.
- Mutation check, each a rebuilt app against the sweep — all caught, each failing exactly its 32
  tests: dark muted text too faint (only the dark tests), light muted text too faint (only light),
  a sideways scroll at tablet width only (only tablet), dark mode not emulated (the guard).
- **The failed main run after the TASK-030 merge** (run 47630436677, 08:58 UTC): the db-push dry
  run couldn't reach the database. Its log needs GitHub sign-in, but the timing matches the owner
  pausing Supabase again to see the live outage page (suggested after that merge), and every later
  main run applied migrations fine. No migration was pending (TASK-030 had none). No action.
- Graph: the sweep's only reach outside the e2e folder is `USER_IDS` from the test fixtures, which
  the test helpers already use. Backlog: #4 and #36 closed; nothing added.

## TASK-033 code review (2026-12-06)

Nothing critical or high. Confirmed: the helper move is line for line (no test lost), the sweep is
safe in parallel (GETs only; the dialog is never submitted; sessions are only read), the build
still gates merges and db-push, `--only-shell` suits every project, and the docs match the code.

- **Accepted, documented:** with `dependencies`, a failing project skips the ones after it, and a
  single project run pulls in the others unless `--no-deps`. The alternatives are worse — phone
  projects side by side collide on data, two runs mean two builds (#36). README and the config say
  so.
- AC3 needed real CI numbers before merging, so they went in from the PR's run
  (`docs/perf/TASK-033-ci-timing.md`). The renamed required checks are in HANDOFF and the PR.

## TASK-033 AC3 — measured on CI (2026-12-06)

**Not met, accepted.** The PR's CI run took 146 s against 101–129 s for the two PR runs before it:
the 64 page views cost about 20–45 s on GitHub's 4-CPU runner, and the savings (headless shell
3–12 s; the dropped build, which was never on the critical path) don't cover it. The plan should
have said so: the evaluate step had already measured that the duplicate build ran beside the e2e
job. The owner kept AC3's wording and marked it not met rather than amend it — the miss and the
trade-off are on record (CSV, `docs/perf/TASK-033-ci-timing.md`, HANDOFF); the way back is #63.
AC1 and AC2 pass.

## EPIC-4 planned (2026-12-06)

The owner asked for four demo features before the presentation (Wed 2026-12-09, freeze Tue
midday): the company palette with a theme toggle, a manager leave calendar, cancelling a pending
request, and an audit CSV export (stretch). None is in the BRD/PRD; each row says so and names the
rule that bounds it. `docs/dev-tasks/epic-4-brand-and-demo-tasks.csv` (TASK-034–037), approved as
drafted. The owner declined a profile-edit page (users are HR's data; rule 7).

## TASK-034 decisions (product owner, 2026-12-06)

All recommended: the toggle is a form posting to a Server Action (no added browser script, works
before hydration); on desktop it sits in the sidebar footer, since there is no top header — AC2's
wording changed to match; sign-in follows the cookie with no toggle of its own; the logo mark and
tab icon move to the logo blue; the notification emails' one teal link becomes `#0073A8`.

## TASK-034 apply notes

- The theme is the `lt_theme` cookie (httpOnly, a year; "match my device" deletes it), read by
  the root layout into `<html data-theme>`. Setting a cookie in a Server Action re-renders the page
  and its layouts in one round trip (Next 16), so no script ever sets the theme — the CSP is
  unchanged. `generateViewport` makes the address-bar colour follow it too.
- The dark tokens are written twice (`[data-theme='dark']`, and `[data-theme='system']` under
  `prefers-color-scheme: dark`). CSS `light-dark()` would avoid that but needs iOS 17.5+, and BR-05
  is about staff phones; a test keeps the two blocks identical instead.
- Only the toggle's busy state is client code (`ThemeOption`, `useFormStatus`); its icons are
  rendered on the server. Both script budgets held.
- `global-error.tsx` replaces the root layout and can't read the cookie: it renders
  `data-theme="system"`, or its dark tokens would never apply.
- `theme.spec.ts` runs once, in the read-only `pages` project (#63: CI time).

## TASK-034 VALIDATE (2026-12-06)

- AC1–AC6 pass. Gates: typecheck, lint, format clean; unit 688 passed (exit 0), DB 240 passed (exit 0); e2e 136 passed
  (exit 0), the 6 new theme cases among them (raw HTML already carries the theme; a bad cookie
  follows the device; the sidebar toggle saves a year-long httpOnly cookie that survives a reload;
  the drawer's labelled choices are 40 px at 375 and 320 with axe).
- **Tokens are checked without a browser**: `tests/theme-tokens.test.ts` computes WCAG contrast
  for every documented pair in both themes, checks the two dark blocks match, and scans the
  components for the blue rules (no `text-brand`; every `bg-action` with `text-action-fg`) — axe
  can't see a rule like "never white text on the logo blue" while the pair happens to pass.
- Mutation check — 12 of 12 caught: the system block drifting from dark, white text on the logo
  blue, a dark token missing, `parseTheme` without its fallback, "system" setting a cookie, the
  cookie readable by scripts, `aria-pressed` never set, choices enabled while saving, the wrong
  choice pressed, global-error without `data-theme`, a button with white text on `bg-action`, and
  (rebuilt app, e2e) the root layout ignoring the cookie.
- Browser audit (production build as `leavetrack_app`): 9 views × 320/375/768/1024/1440 × a
  saved light or dark theme on a device set to the opposite — axe, CSP, no sideways scroll pass
  everywhere. Touch targets fail only at 1024 px, on "Sign out" and the status tabs, which have
  been 32 px from the desktop layout up since TASK-016: not this task's, recorded as #64.
  Screenshots checked by eye (both themes, desktop and phone, drawer open).
- Graph: the new symbols sit in the layout community (`ThemeToggle`, `Sidebar`, `AppShell`) and
  the root layout's; no crossing outside the plan. Backlog: #64 added; none closed.

## TASK-034 code review (2026-12-07)

Nothing critical, high or medium. Confirmed clean: the Server Action re-render updates
`<html data-theme>` with no hydration mismatch; /login, not-found and the outage page all render
under the root layout; the dark blocks in `@layer base` beat `@theme`; no CSP impact; no
server-only import from client code; cookie flags match the session cookie's.

- **Fixed — focus:** while saving, the focused choice was disabled, which can drop keyboard focus
  to the page. It now stays enabled (`aria-disabled`, a second click ignored); the other two are
  disabled. Two new mutations (focus lost, double submit) are caught.
- **Fixed — AC5 coverage:** e2e now asserts not-found and the outage page follow a saved theme.
- **Fixed — the nonce check:** it could pass with no scripts and matched `data-nonce`; it now
  requires scripts and compares each one's nonce with the response's CSP header (a substring
  match: a base64 nonce can hold `+`).
- **Fixed — the source scan:** `\bbg-action\b` also matched `bg-action-hover` (`-` is a word
  boundary); exact class names now. Validation's own scan had the same flaw — `text-danger`
  matched `text-danger-fg` and looked like a failing pair.
- **Fixed — contrast coverage:** status colours as text on cards and the page, link hover, and
  muted text on `primary-subtle` are now tested (all pass) and in the design-system table, whose
  claim now matches the test.
- **Documented:** the Server Action's cross-site protection is Next's own Origin check (the
  proxy's covers /api/ only); the worst a forged post does is change a theme.
- **Not changed (nits):** `NODE_ENV` read directly, as the session cookie does (Next inlines it);
  no optimistic theme switch (one round trip; the saving choice is busy); a `<p>` plus
  `role="group"` instead of `<fieldset>` (equivalent, and a fieldset's legend styling fights the
  sidebar row).

After the fixes: unit 710 passed, e2e 137 passed (both exit 0); mutation check 13 of 13 caught.

## TASK-035 decisions (product owner, 2026-12-07)

Recommended, except one: started from main after PR #22 merged; a classic month grid; 12 months
back and ahead; links into Approvals and from the dashboard. **"Today" is Philippine time**, not
UTC — the staff are in Manila. The owner asked whether every date and time should be: yes for
times shown and the audit's day and month boundaries (all UTC today, 8 hours behind); no change for
leave dates (plain calendar dates) or the accrual month. TASK-035 adds the shared
`APP_TIME_ZONE` and a Manila "today" for the calendar and the dashboard's "this week"; the rest is
**TASK-038** (added to the CSV), since it changes the audit report's SQL. #64 was folded in.

## TASK-035 apply notes

- One scoped SELECT (`getTeamCalendar`): `u.manager_id = $manager`, current staff only
  (`deactivated_at is null` — unlike the queue, which keeps a leaver's requests), approved and
  pending, not soft-deleted, overlapping the month. Bounded by one team and one month, so not paged.
- AC4 vs a ~100 px grid cell: a leave type's colour can't carry its name there, so the grid shows
  no type at all — a status icon, the name, AM/PM, and screen-reader text with type and status.
  The type, dates, status words and a Review link (pending) are in the list under the grid, and on
  each phone day. The grid has no links, so no touch-target problem at tablet width.
- HR's "Decided this month" link stays UTC: it must match a count the SQL makes in UTC, so both
  move in TASK-038.
- jsdom computes "Review" + a visually hidden " Maya's request" as "ReviewMaya…" (Chrome keeps the
  space), so the link uses `aria-label`, which also contains the visible word (WCAG 2.5.3).
- A test that passed for the wrong reason was caught before commit:
  `canAccess('/calendar?month=…')` matched no rule, and unlisted paths are open to everyone.

## TASK-035 VALIDATE (2026-12-07)

- AC1–AC6 pass. Database: 6 tests against real Postgres (Daniel sees only his current reports'
  approved and pending leave; never Sofia's team; no leaver, rejected or soft-deleted request;
  leave crossing either month edge; nothing for an employee or HR). Unit (734 in all): Manila "today" at the
  date line, Monday weeks, month validation (13 months, malformed, injection text), half days,
  the four states, "+N more", `aria-current`, the Review link. e2e: the calendar and HR's
  forbidden page at 768/1280 light and dark; a manager reaching it from the phone menu; a bad
  month's notice; its script budget; and #64's guard (40 px at 1024 px on a touch screen).
- Mutation check — 12 of 12 caught: the manager filter, the leaver filter, rejected shown,
  soft-deleted shown, leave starting before the month dropped, "today" in UTC, half days swapped,
  HR let in, no upper bound on the month, every entry in a grid day, today not marked, and (e2e)
  the 32 px tabs back.
- Browser audit (production build as `leavetrack_app`): the calendar (a full month, this month, a
  bad month, the drawer open), the manager's home, Approvals and My requests at
  320/375/768/1024/1440, a saved light or dark theme on a device set to the opposite — axe, CSP, no
  sideways scroll, and 40 px targets up to and including 1024 px all pass (132 checks); screenshots
  checked by eye. Gates: lint, typecheck, format; unit 734, DB 246, e2e 155 (all exit 0).
- Graph: the new symbols join the request and dashboard communities; the proxy is reached only
  through `ROUTE_ROLES`, as planned. Backlog: #64 resolved; #65 added (an HR admin's direct
  reports have no queue — found while checking AC2).

## TASK-035 code review (2026-12-07)

Nothing critical or high. Confirmed: the scope, leaver, status and deletion filters are all in the
SQL with the manager from the session; month arithmetic at year ends; Manila "today"; label-in-name;
table semantics; no server-only import in client code; the docs agree with the code.

- **Fixed — a test that would break on a date (medium):** the phone test pinned
  `?month=2026-12`, which falls out of the ±12-month range in December 2027. The e2e global setup
  now gives Daniel's team one approved leave (with its audit rows) in the current Manila month, and
  the test opens plain `/calendar`.
- **Fixed — blank days that weren't:** the grid's days from the next and previous month were
  always empty, so someone off over New Year looked like nobody. The page now loads the whole grid
  (`gridRange`) and those days show their leave, dimmed; the lists under the grid and on phones stay
  on the month itself. Two new mutations (blank overflow days, next month's days in the phone list)
  are caught.
- **Fixed:** `?month=a&month=b` checks the first value, so a bad one still gets its notice (e2e);
  the month heading moved out of the `Months` navigation landmark; `/calendar` joined the iPad
  1024 px check; the empty UI & UX backlog table now says "None open"; `todayISO` formats once.

After the fixes: unit 735, DB 246, e2e 157 (all exit 0).

## TASK-036 decisions (product owner, 2026-12-07)

The owner asked whether cancelling should have been a given: yes — neither the BRD nor the PRD has
it (US-01 is submit only), so the only way out was asking the manager to reject, which records a
false decision. All recommended: the cancellation in its own columns (`cancelled_by`,
`cancelled_at`), not the decision fields; four tabs kept (cancelled under All); Cancel on My
requests only; cancelling twice succeeds; one cancelled request in the fixtures. **The BRD and
PRD are not edited** — the owner was told the team doesn't own them — so the gap and a proposed
"US-09" for their owners are in `docs/traceability.md` §5.

## TASK-036 apply notes

- **Two migrations, not one.** Postgres can't use an enum value in the transaction that adds it,
  and each migration file is one transaction (Supabase CLI and `tests/support/test-db.ts`).
- **A second list of action names lived in the database:** `api_rate_limits` has
  `check (action in ('submit', 'decide'))`, so every cancel would have failed at the rate limiter.
  Found when adding `cancel` to `API_LIMITS`; the second migration widens it, with a test.
- `guard_decision` keeps its old error text ("decisions are final"), so the TASK-014 finality tests
  pass untouched; it now also lets only the requester cancel, only from pending, and stamps
  `cancelled_at` itself.
- The My requests tabs were built from `LEAVE_STATUSES`, so the new status would have added a fifth
  tab silently; they're an explicit list now. The paging e2e test (Pending + Approved + Rejected =
  All) counts the visible Cancelled rows too.

## TASK-036 VALIDATE (2026-12-07)

- AC1–AC6 pass. Gates: lint, typecheck, format; unit 750, DB 261, e2e 163 (all exit 0).
- **The real migration path:** the Supabase CLI (3.3.0, local stack, Postgres 17.12) applied all 13
  migrations with `db reset` — the enum file, then the one using it — and on that database a
  cancel worked with the time stamped by the trigger, and reversing it was refused. Rolled back.
- Mutation check — 14 of 14 caught: anyone may cancel (trigger), a forged `cancelled_at`, a
  changeable cancellation time, a cancellation carrying a decision, the rate limiter refusing
  `cancel`, the lock not scoped to the requester, a retry erroring, no audit row, no row lock (the
  race), no rate limit, body fields accepted, Cancel on the dashboard, Cancel on decided rows, and
  (e2e) a fifth tab.
- Browser audit (production build as `leavetrack_app`): My requests, the cancel dialog open, and HR's
  audit report with a cancellation at 320/375/768/1024/1440, a saved theme against the device —
  axe, CSP, no sideways scroll, 40 px targets pass (60 checks). **By eye: the dialog's text was
  right-aligned on phones** — it inherited the phone card's right-aligned value column. Fixed in the
  shared Dialog (`text-left`) with a test.
- Graph: the cancel path joins the request, error and proxy communities through the route registry,
  as planned. Backlog: #66 added (focus after a cancel); none closed. #59 is answered for cancels
  only (a retry succeeds).

## TASK-036 code review (2026-12-07)

Nothing critical or high. Confirmed: the guard (finality includes the cancel fields; only the
requester, only from pending, NULL caught by `is distinct from`; the database's own time; no
insert can start cancelled), the migrations on a live database (idempotent `add value`, same
constraint name, every row fits, metadata-only columns), no leak of cancelled into anything pending,
the lock and idempotency, the API, and the docs.

- **Fixed — focus after a cancel (medium, was #66):** a `CancelAnnouncer` above the list on My
  requests says "Request cancelled: …" (a status message) and takes focus once the refreshed row has
  lost its button. Unit and e2e assert the focus; #66 is resolved here.
- **Fixed:** `?status=cancelled` is no filter any more (only the tabs' statuses are); a decision
  email can only be for approved or rejected (the type and a guard — the compiler now refuses the
  old shape); "Decided this month" and the Decided tab say `status in ('approved', 'rejected')`
  rather than "not pending"; `TAB_STATUSES` moved below the imports.
- **Fixed — a race test that could pass without racing:** it slept 250 ms and assumed the cancel was
  waiting; it now polls `pg_stat_activity` until the cancel is waiting on a lock, then releases.
- **Not changed:** the rate limit is claimed before the id and body are checked, as AGENTS.md says
  (so a malformed request counts) — consistent with submit and decide.

After the fixes: unit 750, DB 261, e2e 163 (all exit 0); 4 more mutations caught.

## TASK-038 decisions (product owner, 2026-12-07)

All recommended: every clock time says PHT; the audit page and its API both use Manila days (and
TASK-037's export inherits them); TASK-037's AC3 now says Philippine time, so the file matches the
screen. The owner's question in TASK-035 started this: "all our dates and times should be based on
Manila time, right?" — yes for what people see and the days they filter by; no for storage,
cursors, cron and the accrual month.

## TASK-038 apply notes

- `formatDateTime` shows Manila time with "PHT"; `formatDate` gives a moment its Manila day and
  leaves a calendar date (leave dates, the accrual period) as it is. Emails needed nothing: they
  show only leave dates.
- The audit filters and "Decided this month" use `at time zone $zone` with `APP_TIME_ZONE` as a
  parameter. Page cursors stay `at time zone 'UTC'` microsecond strings.
- The "Decided this month" link was built in the dashboard page, where only e2e could check it —
  and that check can't tell UTC from Manila outside 00:00–08:00 Manila. It moved into
  `monthSoFar(today)` with a unit test at the boundary (validate).

## TASK-038 VALIDATE (2026-12-07)

- AC1–AC4 pass. Gates: lint, typecheck, format; unit 754, DB 262, e2e 163 (all exit 0).
- Mutation check — 9 of 9 caught: clock times back in UTC, no zone label, a moment's day in UTC,
  the month-so-far wrong, the audit `from` and `to` in UTC, this month and its boundaries in UTC,
  and (AC4) the page cursor moved to Manila (three paging tests fail).
- Index: `EXPLAIN` of the Manila filter on the e2e database turns 1–30 Nov in Manila into
  `2026-10-31 16:00 UTC … 2026-11-30 16:00 UTC` and uses `audit_log_occurred_at_idx`.
- Production build: the audit report, the HR home (Monitoring card), Leave policies and My requests
  at 375 and 1440 show no "UTC" and do show "PHT" where there are times; axe and no sideways scroll
  pass. Screenshots checked by eye.
- Graph: the new symbols stay in the dates, audit and dashboard communities. Backlog: none added or
  closed.

## TASK-038 code review (2026-12-07)

Nothing critical, high or medium. Confirmed: every timestamp people see goes through the Manila
formatters and no calendar date is shifted (no length-10 timestamps, no bare date through the Manila
formatter); no UTC day or month logic is left in user-facing code (cron, cursors and the accrual
period are UTC on purpose); the zone as a bind parameter resolves to `timezone(text, timestamp)` and
keeps the index; no daylight-saving assumption; docs match code.

- **Fixed:** the HR tile's count and its link read the clock once (`now` passed to both), so at the
  moment a Manila month turns they can't name different months; the e2e link check reads Manila's
  today before and after the page loads, so a run across midnight passes; `lib/data/accrual.ts` says
  why the UTC accrual month and the staff's month always agree (the job runs at 08:05 Manila).
- **A contract change, on purpose:** `GET /api/audit/:userId`'s `from` / `to` are now Manila days —
  a moment at 20:00 UTC on the 10th belongs to the 11th. The app is its only caller; the route and
  schema comments say so.
- **Not changed:** a browser whose ICU prints "Sep" where Node prints "Sept" could differ for
  September dates in a client component — this predates the task (calendar dates already used it)
  and current browsers agree.

## TASK-037 decisions (product owner, 2026-12-07)

The owner asked whether the BRD/PRD already covered auditing: yes — BR-04 and US-05 ("query the
full decision history … so that I can produce compliance records on request"), built in TASK-015.
Export is never named; a file is the natural way to "produce" records for Legal, so TASK-037 traces
to US-05 rather than being a new requirement. All recommended: started after PR #25 (Philippine
time) merged; times as ISO 8601 with +08:00; rate-limited (10 an hour, a constraint migration);
exactly what the report shows (soft-deleted left out).

## TASK-037 apply notes

- One SELECT for the screen, the per-employee API and the file (`selectAuditEntries`), so they
  can't disagree; the export reads it in keyset batches of 500 without the report's window count
  (recounting the rest every batch would be quadratic). No server-side cursor, so nothing pins a
  pooled connection.
- Every refusal (401, 403, 429, 400) comes before the first byte, as an envelope; a failure
  mid-file aborts the download and reaches Sentry.
- The link is a plain `<a download>`: `next/link` would prefetch the API or route to it.
- `/api/audit/export` sits before `/api/audit/:userId` in the registry (first match wins); Next's
  router prefers the static segment anyway.

## TASK-037 VALIDATE (2026-12-07)

- AC1–AC5 pass. Gates: lint, typecheck, format; unit 785, DB 267, e2e 165 (all exit 0).
- Mutation check — 13 of 13 caught: formulas not defused, tab/CR not treated as formula starts,
  quotes not doubled, no BOM, times in UTC, anyone may export, no rate limit, a name in the log, a
  name (id) in the filename, a row repeated at each batch edge, stopping after one batch, the
  filters ignored, and the database refusing `export`.
- Scale: 40,000 audit rows exported through the real batches and CSV rows in 0.5 s — 81 batches,
  8.4 MB, in order; one batch held at a time.
- A real download from the production build, parsed with Python's strict CSV reader: BOM, CRLF,
  13 columns on every row, all 25 entries, every time ending +08:00, no cell starting a live
  formula, cancellations included.
- Graph: the export forms its own community, joined to `data/audit` and the proxy through the
  registry, as planned. Backlog: #49 resolved.

## TASK-037 code review (2026-12-07)

Nothing critical or high. Confirmed: CSV injection covered (DDE `=cmd|`, tab and CR; leading spaces
and full-width signs aren't formulas to Excel or Sheets; nothing we emit legitimately starts with
"-"), RFC 4180, the filename built only from validated dates, HR checked in the handler and by the
proxy prefix, the keyset with microsecond-exact cursors, the refactor's SQL unchanged, no
connection held between batches, logs without names.

- **Fixed — a cancelled download reported as a failure (medium):** a tab closed mid-export made
  the in-flight read enqueue on a closed stream and land in the error path, so every abandoned
  export would have been a Sentry event. A `cancelled` flag stops it; it's logged at info
  (`audit.export_cancelled`). The generator's shutdown isn't awaited — the new test found that
  awaiting it while a batch was in flight deadlocked.
- **Fixed — the first batch before the first byte:** it's read before the response starts, so a
  database outage there is a 503 with Retry-After, not a 200 with an empty file. The doc comment is
  now true.
- **Fixed — filters checked before the rate limit:** a mistyped link is a 400 that doesn't spend
  one of the 10 exports an hour (the AGENTS.md "right after the session" rule is about writes).
- **Fixed:** the CSV comment and backlog #49 say the apostrophe is visible — a deliberate trade for
  a compliance file; the link's extra words are screen-reader text after the visible label instead
  of an `aria-label`.

After the fixes: unit, DB and e2e all pass (counts in HANDOFF); 3 more mutations caught.

## TASK-039 decisions (product owner, 2026-12-07)

The owner asked for employees to see their own leave on a calendar, then asked how that fits
managers, who already had "Team calendar". Recommended and accepted: one Calendar page under My leave
for everyone; managers get Mine / My team tabs, and the team view includes the manager, marked "You"
— the question it answers is whether the team is covered. Also: the Mine grid names the leave type;
your own pending leave links to Manage (My requests, to cancel); /calendar opens on Mine; the
dashboard's "Out this week" opens the team tab. Not in the BRD/PRD; traced to BR-03 / US-02.

## TASK-039 apply notes

- One shared "calendar leave" condition (approved or pending, not deleted, overlapping) for both
  queries. The team scope is `((reports and current) or me)` — the parentheses keep leavers out.
- TASK-035's manager-only `/calendar` route rule is gone: every role has a calendar, and whose
  leave is decided in SQL from the session (`?view=team` from a non-manager is their own). Its
  tests were rewritten, not deleted: HR sees only their own instead of "forbidden".
- The team legend says "awaiting a decision" (it can include your own leave, which isn't yours to
  decide); Mine says "awaiting your manager".

## TASK-039 VALIDATE (2026-12-07)

- AC1–AC4 pass. Gates: lint, typecheck, format; unit 793, DB 269, e2e 171 (all exit 0).
- Mutation check — 10 of 10 caught: the team scope without its parentheses, the team view without
  the manager, my calendar unscoped, a non-manager given the team view, the calendar locked to
  managers again, Review on your own leave, the Mine grid naming you, own entries not marked "You",
  Manage pointing at all requests, and (e2e, added in validate) the dashboard link losing
  `view=team`.
- Browser audit (production build): an employee's, a manager's (both tabs) and HR's calendar at
  320/375/768/1024/1440, light and dark — axe, no sideways scroll, 40 px targets (80 checks);
  screenshots show "You" in the team view with no Review, and the employee's own view naming the
  leave type with Manage.
- Graph: the new symbols stay in the calendar, team and nav communities; the proxy is reached only
  through ROUTE_ROLES (one rule removed, as planned). Backlog: none added or closed (#65 unchanged).

## TASK-039 code review (2026-12-07)

Nothing critical, high or medium. Confirmed: no way to see someone else's leave (both scopes in SQL
from the session, the `or` parenthesised, the role from `users` on every request, a leaver can't hold
a session), the route rule's removal consistent with the nav, URL arrays and bad months handled,
"You" / Manage / Review right, accessibility of the tabs and headings. The reviewer's shell was
blocked for most of its run (no diff, no grep, tests unread), so the repo-wide grep for stale
"manager-only" wording was done after: only the comments below.

- **Fixed:** the Mine legend said "awaiting your manager" — wrong for HR and managers with no
  manager, whose leave HR decides; both views now say "awaiting a decision". The component is
  `LeaveCalendar` (was `TeamCalendar`) with `view` required, so a new caller can't fall into team
  wording. Two comments still said "team calendar" / "managers".
- **Kept:** the dashboard's "Team calendar" link text — it opens the team tab.

## TASK-040 decisions (product owner, 2026-12-07)

The owner noticed Isabel's approved leave was on no manager's calendar and asked who approves whom,
and whether HR should see everyone. Explained: employees → their manager; everyone with no manager
(managers and HR admins) → any HR admin but themselves. Recommended and accepted: HR's Calendar keeps
Mine as its main view and gains "People I review" — the same set as HR's approval queue — not an
org-wide view (scale, and sick leave is sensitive personal information under the Data Privacy Act:
#68). Reuses `?view=team` (the label follows the role); no dashboard link for HR. The owner also
asked how hard 2FA would be: about 2–3 days, logged as #67 for after the demo.

## TASK-040 apply notes

- `getReviewCalendar` sits beside `pendingScope` and uses its HR rule (`manager_id is null`), plus
  current staff only and the HR admin themself; the component's third view, `review`, is the team
  view with its own words.
- Three TASK-039 expectations changed with the new fixtures: Sofia's and Priya's own leave now
  rightly appear on their own calendars.

## TASK-040 VALIDATE (2026-12-07)

- AC1–AC4 pass. Gates: lint, typecheck, format; unit 794, DB 271, e2e 177 (all exit 0).
- A test gap closed in validate: HR's tab running the wrong query would have shown an empty tab
  that every test accepted; the e2e setup now gives a manager a day off this month and the HR phone
  test must find him on "People I review".
- Mutation check — 7 of 7 caught: an employee given the second tab, HR denied it, the review scope
  without its parentheses, employees with a manager leaking in, leavers leaking in, the review
  view's words lost, and (e2e) HR's tab running the manager query.
- Browser audit (production build): HR's review tab at 320/375/768/1024/1440, light and dark — axe,
  no sideways scroll, 40 px targets; the screenshot shows Daniel (a manager) and no employee.
- Backlog: #67 (2FA) and #68 (org-wide HR calendar declined) added; #65 now mentions the calendar.

## TASK-040 code review (2026-12-07)

Nothing critical, high or medium (the reviewer's shell worked: diff read, repo grepped). Confirmed:
nothing beyond the people HR reviews leaks (employees with a manager, leavers, rejected, cancelled
and deleted all excluded; #65's gap documented), the scope matches HR's queue plus "You", role and
view resolution, Manage before Review on your own pending, the seeded e2e row valid and asserted
nowhere else. The worry that the seeded 17th might fall on a weekend doesn't apply: the calendar
shows every calendar day (leave counts weekends, for shift workers).

- **Fixed:** the design-system `LeaveCalendar` row and four comments (the component's view prop,
  the stranded `Viewer` comment, the access-rules note, `CALENDAR_VIEWS` — the URL's `team` is HR's
  review tab) now include HR's view; the review empty state says "everyone with no manager" instead
  of naming roles.

## Fix: audit filter alignment (2026-12-07)

The owner saw the audit filters misaligned on desktop: the row lines controls up by their bottom
edge, and only the two dates carried a hint ("Philippine time; this day is included"), lifting
their inputs. The owner suggested an ⓘ hover tooltip; declined because phones can't hover, the note
is needed to filter correctly, and an accessible tooltip would add script. Instead one shared note,
"Dates are Philippine time, and both the From and To days are included.", sits right after the
dates on phones and under the whole row on desktop (`xl:order-last`), and both dates point to it
(`FormField describedBy`). Checked in the production build: at 1280 and 1440 the four controls'
bottoms match within 1 px; axe, no sideways scroll and 40 px targets at 375–1440, light and dark; a
unit test (and a mutation) keeps both dates described.

## TASK-041 decisions (product owner, 2026-12-07)

Found by the owner's first try: a pending leave on the calendar looked clickable and wasn't (the
Manage and Review links lived in the list under the grid). All recommended: (1a) the requester,
their manager, the decider and any HR admin may open a request — HR reads every request in the
audit report already; (2a) the page offers Cancel on your own pending request and "Review in
Approvals" for a reviewer, never a second decision UI; (3a) grid entries become links of at least
24px (WCAG 2.5.8) as a narrow, marked exception to the 40px rule, the full-size list being the
equivalent; (4a) links from the calendar, My requests, approval cards and the audit report. Before
apply, the owner asked about phones: the day list's entries became the link themselves (no extra
"View" link, which would crowd 320px), Manage was dropped (Cancel is on the request's page), Review
kept.

## TASK-041 apply notes

- `getRequestDetails` is one SELECT (request, flags, history as `json_agg`), so it's one snapshot.
  The scope is an OR in the WHERE; HR is checked from `users` in a CTE, current staff only.
- The DB test caught three-valued logic: for HR's own request (no manager), `manager_id = me` is
  null, so `canReview` came back null, not false — `coalesce(…, false)`.
- The e2e sweep caught a dead end: a manager viewing a decided request had no control at all (the
  touch-target guard found none). The header now has a way back: your list, HR's audit history of
  the person, or the team calendar at the leave's month.
- "Request not found" is a `not-found.tsx` inside the app (with its navigation). Its HTTP status is
  200 with `noindex`, not 404: the app's `loading.tsx` starts the response before the page knows
  (Next's documented behaviour). Every case looks the same, so nothing is revealed.

## TASK-041 VALIDATE (2026-12-07)

- AC1–AC5 pass. Gates: 804 unit, 283 DB (12 new), 195 e2e (the page in the 768/1280 light and dark
  sweep with axe; a phone flow: tablet grid → page, phone day list → page → cancel; not found for
  someone else's, an unknown and a malformed id); the page within its script budget.
- Mutation checks, 17 of 17 caught: each of the four scope branches dropped, everyone sees
  everything, deleted shown, a former HR admin still HR, HR reviewing their own or a managed
  person's request, review on a decided request, cancel on someone else's, history newest first;
  Review shown to everyone, Cancel never shown, the grid link's dense mark removed, Review on your
  own leave, the list's link to the wrong place.
- Browser audit (production build): the page as employee, manager (decided and to review), HR and
  not found at 320/768/1440 — axe, no sideways scroll; grid links measured at 768/1024/1440: at
  least 24px tall and 88px wide.

## Reflection: AI verifies, a human accepts (2026-12-07)

TASK-041 exists because the owner clicked a calendar entry that every test said was fine. The tests
proved what we designed — the links existed, at 40px, with names — not that the design matched
what a person would try. Measured against the training's verification ladder (self-check → peer
review → gate review), `/validate` is a rigorous **self-check** (the AI checking its own work, with
mutation checks to show the tests have teeth) and `/code-review` stands in for **peer review**, but
the **human layer** had no step: on a solo project with an AI, every layer can collapse into the AI.
The training's cycle says Validate runs "the checklist, the tests, the gate" without saying who.
From TASK-041, `/validate` ends with a 3–5 step "Try it yourself" checklist for the owner on the
live site, each step tied to an AC and at least one a negative case; what the owner finds goes back
through `/evaluate`.

## TASK-041 code review (2026-12-07)

Nothing critical, high or medium (the reviewer's shell worked: diff and code read). Confirmed: the
scope lives in the WHERE from the session; deleted excluded; the history shows nothing the viewer
couldn't see; the requester's email never reaches the browser (the page is a Server Component and
the only client part gets an id and a summary); `/requests/new` wins over `[id]`; the 200 "not
found" reveals nothing.

- **Fixed:** "Review in Approvals" now follows the queues' roles, as `lib/data/team.ts` does — the
  `manager_id = me` branch only for a current manager, so an HR admin or an employee set as someone's
  manager isn't sent to a queue that won't list the request (two DB tests, two mutations caught).
- **Fixed:** a decider who no longer manages the person got a back link to a team calendar that no
  longer shows them; the page now knows whether you are the _current_ manager (`isManager`) and
  sends a former one to "Your decisions" (`/approvals?view=decided`).
- **Kept:** a multi-day request has one small link per grid day plus the list's — the grid is a
  calendar, and the list is the full-size equivalent.

## TASK-042 decisions (product owner, 2026-12-07)

Ideas from another AI assistant, checked against the code before choosing. Two already existed (a
manager's "Out this week" card; the submit form's live day count, balance and warning; the balance
page's confirmed and pending). Declined: counting working days only (it changes what leave costs —
the rule is calendar days for shift workers), a year-end projection (needs answers on caps and
pending), filter pills (Approvals has Pending and Decided), quick date chips (native pickers are one
tap). Kept, all recommended: overlap on a manager's pending cards, including the manager's own leave
and pending leave, each labelled (1a, 2a); "Waiting 3+ days" and "Starts today / tomorrow / Started
N days ago" only (3a); the yearly equivalent in the table and live in the dialog (4a); and the
request page's "Working days" label corrected to "Days" (found while checking the ideas).

## TASK-042 apply and VALIDATE (2026-12-07)

- The overlap is a subquery in the queue's own SELECT with the queue's own scope, current staff
  only; HR's queue and decided cards get `[]`. The bulk rate field has no yearly hint: one hint in
  that row of controls would misalign it, the bug just fixed on the audit page.
- **Mutation checks: 21 of 21 caught, after two misses.** HR getting overlaps slipped through
  because HR had no leave of their own on the test dates (now seeded); and "starts in" counted from
  the server clock instead of Manila's today passed the test, because UTC and Manila dates differ
  only from 00:00 to 08:00 PHT. Manila's today is now passed into `getTeamRequests` (the page and
  API use `todayISO()`), so the tests pin it — pattern 8u.
- Gates: 814 unit, 290 DB, 195 e2e. Browser audit (production build) with a real overlap seeded:
  Approvals at 320/375/768/1440 light and dark — axe, no sideways scroll, 40 px targets; Policies
  and the Edit dialog at 375/1440 light and dark. The scratch run's one axe failure was the dialog
  checked mid-fade (the sweep waits for animations); the hint's colours were unchanged.
- The dialog's hint said "New rate = 15 days a year" before anything was typed; it now says
  "This rate".

## TASK-042 code review (2026-12-07)

Nothing critical, high or medium (the reviewer's shell worked: diff read, indexes and tests
grepped). Confirmed: the overlap is gated to a manager's pending view (HR, even as someone's
`manager_id`, gets none), excludes leavers, the requester, deleted, rejected and cancelled, and
widens nothing; `today` is evaluated per call; the date difference arrives as a number; the API's
extra fields break no test; the correlated subquery uses the user index at queue sizes.

- **Fixed:** each "Also off" entry is keyed by its request id (`requestId` in the JSON), not person
  and start date, which could repeat.
- **Kept:** a person with two overlapping requests appears twice — accurate; the hint changing as HR
  types is not a live region, so screen readers read it on focus only.

## TASK-043 decisions, apply and VALIDATE (2026-12-07)

The owner asked for creative, visible touches (creativity is part of the grading). All recommended:
the "needs attention" lines for managers only (1a); "soon" = today, tomorrow or already started,
the same as the cards' badges (2a); one shared definition, `lib/utils/urgency.ts`, used by the
cards and by the SQL counts (3a); a vertical timeline with round icons (4a).

- `countAttention` counts in one SELECT with `count(*) filter (…)`, the pending queue's own scope,
  and Manila's today passed in; `getTeamSummary` uses it instead of a separate pending count, so
  there is no third pending query (#29).
- `AttentionLines` lives in its own component (a page file shouldn't export other components); its
  words are `text-fg` with the icon in `text-pending` — amber text on the card surface isn't a
  verified pair.
- The tests caught a real gap: the history's space before "(Employee)" was a margin, so the text
  read "you(Employee)"; it's now a real space (it also existed in TASK-041's list).
- **Mutations: 7 of 7 meaningful caught, after closing two gaps** — no test request had waited
  exactly 3 days, and none sat on the Manila-midnight boundary at the threshold (now: noon on the
  6th = 3 days; 00:30 PHT on the 7th = 2 days, though still the 6th in UTC). The test "timeline
  icons are hidden" was vacuous — lucide marks its icons `aria-hidden` itself — so it was dropped,
  not kept as a check that can't fail; the e2e axe sweep covers the page.
- The DB test proves AC2 directly: for Daniel, Sofia and HR, the counts equal the number of cards
  whose badges show, on a pinned day.
- Gates: 819 unit, 293 DB, 195 e2e. Browser audit (production build): the manager's home ("4
  waiting 3+ days · 2 start soon") and a request's timeline at 320/768/1440, light and dark — axe,
  no sideways scroll, 40 px targets.
- **Owner's find before commit:** on desktop, approval cards in one row had different heights when
  one carried a balance warning, so Reject/Approve sat at different heights. Each card now fills
  its grid cell (`h-full`, the article a flex column) and the buttons sit at the bottom
  (`mt-auto`). Measured in the production build: every row's cards are the same height and their
  Approve buttons share a bottom edge at 1280 and 1440; phones (one column) unchanged; axe clean.

## TASK-043 code review (2026-12-07)

Nothing critical, high or medium (read-only review). Confirmed: `countAttention` and the cards
compute waiting and starting identically, through the same scope (HR's own request never counted);
the type-only import of `TeamSummary` is erased and unreachable from client code; the grid cell
stretches, so `h-full` holds; the timeline's rule geometry works with wrapped text at 320px.

- **Fixed:** the tile said "N start soon" while counting requests already started; it now says
  "N start by tomorrow", true of both.
- **Fixed:** the dashboard reads Manila's today once, for both the week and the counts.
- **Fixed:** the urgency rules are imported from `lib/utils/urgency` directly; the re-export from
  the client card is gone (a server component calling a function through a `'use client'` module
  would get a client reference).

## TASK-044 decisions, apply and VALIDATE (2026-12-07)

The owner chose both creative touches: "Add to calendar" and a next-leave countdown. Decisions:
approved requests only (1a); your own titled "Vacation leave", someone else's "Name: Vacation
leave" (2a); **the owner added a rate limit** where none was recommended (3b): 30 downloads an
hour, which needed a forward-only migration adding 'calendar' to `api_rate_limits`' action check
(as TASK-036 and TASK-037 did); the countdown on everyone's home (4a).

- The file is read only through `getRequestDetails` (TASK-041's scope); unknown, someone else's,
  deleted and not approved all get one 404 envelope. It never carries the reason, an email or the
  decision note — calendar apps sync to third parties. `lib/export/ics.ts` is pure: DTEND is the
  day after the last day (exclusive), TEXT is escaped, lines fold at 75 octets without splitting a
  UTF-8 character, CRLF throughout.
- **Axe caught a real problem** in the first e2e run: the link's accessible name ("Add Sick leave …
  to your calendar") didn't contain its visible text ("Add to calendar"), failing WCAG 2.5.3 for
  voice-control users. It is now "Add to calendar: Sick leave, 6 Oct – 7 Oct 2026".
- **Mutations: 15 of 15 caught** — pending files allowed, no rate limit, scope from the wrong id,
  a cacheable response, an inclusive DTEND, unescaped commas, over-long continuation lines, someone
  else's event unnamed, the reason leaking; pending, deleted or the latest counted as next leave,
  "on leave today" lost; no "tomorrow"; the link on a pending request.
- Gates: 847 unit, 298 DB, 199 e2e (a real download on a phone, checked line by line; 404s for
  someone else's and a pending request). Browser audit: the manager's and employee's homes and an
  approved request at 320/768/1440, light and dark — axe, no sideways scroll, 40 px targets.
- Not done: parsing a downloaded file with an independent iCalendar library — installing one was
  not permitted in this environment. The unit tests check the structure; the owner's "Try it
  yourself" imports a real file into a calendar app.

## TASK-044 code review (2026-12-07)

Nothing critical or high. Confirmed: folding, DTSTAMP, the exclusive DTEND and the stable UID are
right; the filename can't inject a header; the route's scope is the request page's; the migration
touches only the action check (no other list of actions, no grant change); next-leave ordering and
the last-day case are right; "in 14 days" passes contrast.

- **Fixed (medium): semicolons weren't escaped.** In JavaScript `'\;'` is just `;`, and the test
  expected the same literal, so both agreed on the wrong answer — and the mutation run covered
  commas, not semicolons. A name like "Smith; Jr" went into SUMMARY unescaped. Now `'\;'`, and the
  test states its expectations as `String.raw`, so they can't share the code's escaping; reverting
  the fix fails it.
- **Fixed:** the id is validated before the rate limit is claimed, so a mistyped link doesn't spend
  one of the 30 an hour (as the audit export does); tested.
- **Fixed:** the next-leave section has a visually hidden heading, like its sibling sections.
- **Kept:** the `download` attribute (the server's `Content-Disposition: attachment` decides
  either way); half days stay a note in the event and the countdown says "back on" the next day.

## Fix: approval card layout (2026-12-07)

The owner found the Approvals cards mismatched on desktop: in a two-column grid, cards with and
without notices had different heights, and TASK-043's equal-height fix left empty gaps and a
"Submitted / Details" line at a different height in each card. Another assistant's suggestions
were reviewed and taken with one wording change: the queue is one column (`max-w-3xl` — a queue is
worked through in order); every card follows one order — header, reason, notices (coverage,
shortfall, decision, error) together, then a footer with "Submitted · Details" and the actions;
the redundant "Pending" pill is hidden on the Pending tab (kept on Decided); the shortfall reads
"Short by 1 day: balance 3 days, request 4 days. Approving takes it negative." Checked: unit tests
for the order and the pill, the full e2e suite, and an audit at 320/375/768/1440 light and dark
(axe, no sideways scroll, 40 px targets, every card in one column).

- **Code review** (nothing critical, high or medium): each notice is now built once and the stack
  shows only if any exists, so the two can't drift; the Details link moved out of a `<p>`, so the
  e2e touch-target check measures it again (it was exempt as running text); a comment records that
  the tab (`aria-current`) and the list's heading convey "pending" now the pill is hidden. Kept:
  the skeleton's small height shift; the error alert stays `role=alert`.

## EPIC-5 · TASK-045 — CTO leave type and the credits ledger (2026-12-08)

The owner chose to build EPIC-5 unattended, task by task on stacked branches, merging nothing
(merging pushes migrations to production; the CI `db-push` job runs only on pushes to `main`,
checked before the first push). Decisions, all recommended: CTO is `tracks_balance = false` plus a
new `credited` flag, so every accrual path already ignores it (1a); hidden from the request form,
and the API refuses it, until TASK-048 (2a); a credit counts for leave up to and including its last
day, 3 months after the day worked (3a); two demo credits for Maya in the fixtures (4a); nothing
merged before the demo (5a).

- **A second opinion before validating found a real bug.** The first balance math was a running
  total ordered by expiry, which let an already-expired credit absorb later leave and overstated
  what was left. It's now one shared rule, `allocateCto` (`lib/utils/cto.ts`): leave in date order,
  each from credits earned before it and still valid on its last day, soonest-to-expire first —
  the same function TASK-048 will use to check spending. A DB test covers exactly the failing case.
- The new test's first expectation was wrong (a one-day leave is 1 day, not half); the code was
  right, and the test still proves the expired credit isn't consumed.
- e2e: the seed's credits have fixed dates that expire, so the global setup credits Maya a week
  before Manila's today; date-specific checks stay in DB tests with a pinned `today`.
- The balance grid became 1 → 2 → 4 columns: with four types, 2 × 2 instead of 3 + 1.
- Gates: 862 unit, 313 DB, 199 e2e. Mutations 13/13 (one first reported as a miss was a malformed
  mutation that renamed the update trigger instead of removing it; rerun correctly, caught). Browser
  audit: balance page and home at 320/768/1024/1440, light and dark — axe, no sideways scroll, 40 px.

## EPIC-5 · TASK-045 code review (2026-12-08)

Nothing critical or high. Confirmed: the allocation (half days, a leave spanning an expiry, ties,
greedy soonest-expiry is sound), the generated expiry is immutable on Postgres 17, the triggers and
grants, rules 1, 2, 5, 6 and 7, and every caller of `getBalanceSummaries`.

- **Fixed (medium): the database didn't refuse CTO leave requests** — only `submitLeaveRequest`
  did, and the app role can insert `leave_requests`. A new trigger, `leave_requests_no_credited`,
  refuses insert or a type change to CTO; TASK-048 drops it in the migration that adds its own
  checks. Negative DB test added; tests that stand in for TASK-048 lift it for their own insert.
- **Recorded (medium): merging TASK-045 alone is user-visible** (a CTO card nobody can earn or use).
  EPIC-5 merges as a whole after the demo — HANDOFF says so, with re-dating the seed's credits.
- **Fixed:** a credit for a day still to come no longer counts as available (TASK-046 also refuses
  future dates); an expired credit's "Left" shows "—" ("None, expired"), not unusable days; the
  credits skeleton is a `role="status"` region; the balance skeleton has 4 cards.
- **For TASK-048 (noted):** the spend check must read credits and CTO leave in one transaction with
  a lock — the display's two parallel reads are fine for display only. The balance page reads the
  ledger twice (once inside the summaries): cheap, left.

## EPIC-5 · TASK-046 — managers and HR credit CTO (2026-12-08)

Decisions (recommended, taken unattended): the "Credit CTO" action lives on Approvals, the page
where approvers already work (1a); who may be credited is the queues' scope — a manager's current
direct reports, HR's people with no manager, never yourself — and it is part of the insert, so
anyone else gets one 403 and nothing is written (2a); the day worked is Manila's today or earlier
and recent enough that its credit hasn't expired (3a); the credit row itself is the record —
`audit_log` rows must belong to a leave request, so a credit isn't forced into it (4a); 60 grants an
hour (5a); **reversing a mistaken credit is deferred** (backlog #71), so AC3 is PARTIAL.

- The usage limit cut the run after the first commit (`ab56220`, work in progress): the route
  test's table of bad bodies didn't typecheck (mixed shapes in `it.each`); typed, it passes.
- **Mutations 10/10, after one gap:** "quarter days pass validation" slipped through because the
  tests used 0.25, which the half-day minimum already refuses; 1.25 now tests the half-step rule.
- Gates: 879 unit, 324 DB, 203 e2e (a manager credits Maya on a phone, axe on the open dialog, and
  Maya sees the credit; an employee's POST is refused by the route rule).
- **Code review** (nothing critical or high):
  - **Fixed (medium):** submitting again (Enter) while a credit was being sent could record it twice,
    permanently, since reversal is deferred; `submit` now returns while busy (tested; the mutation
    is caught). A lost response says to check the credits before retrying, because it may have saved.
  - **Fixed (medium):** the success message sat in the page header's actions and could widen it; it
    is capped at `max-w-sm`.
  - **Fixed:** the grant locks the person (`for share of u`) so a reassignment or a leaver committing
    meanwhile is re-checked (rule 1); a failed grantee list says "Crediting CTO is unavailable right
    now" instead of hiding the button; an empty day count asks for one instead of "at least half a
    day"; Cancel clears the form like Escape.
  - Gates after the fixes: 883 unit, 324 DB, 203 e2e (as the app role, so `for share` is allowed).

## EPIC-5 · TASK-047 — employees claim CTO for approval (2026-12-08)

Decisions (recommended, unattended): a `cto_claims` table with a guard trigger mirroring
`guard_decision`, approving writes exactly one linked credit in the same transaction (1a); claims
share the leave request rate-limit buckets — the same human actions — so no action-list migration
(2a); employees claim and cancel on the balance page, reviewers decide in a "CTO claims" section on
Approvals → Pending, and the Pending count and nav badge include them (3a); the day rules are the
grant's, re-checked at approval so an already-expired credit can't be approved (4a); no emails (5a).

- **The DB tests caught a real bug at once:** the submit used `WITH … INSERT` and selected the row
  in the same statement, which Postgres can't see — every claim came back empty. It now inserts,
  then reads.
- **Mutations 11/11, after two gaps:** "leavers can claim" had no test; the nav badge's sum lived in
  the layout, untested — it moved to `countApprovalsWaiting` (`lib/data/approvals-waiting.ts`) with
  a DB test. When only claims are waiting, the leave queue's "You're all caught up" is hidden.
- Gates: 898 unit, 340 DB, 205 e2e — the whole flow on a phone: Maya claims, Daniel approves, the
  claim says Credited and the credit appears.
- **Code review** (nothing critical or high; locking, finality and scope confirmed):
  - **Fixed (medium): the same day could be credited twice** — a claim and a grant, or two claims.
    New rule, enforced by the database: one CTO credit per person per day worked
    (`cto_credits_user_day_idx`) and one live claim per day (`cto_claims_user_day_idx`); grants,
    claims and approvals answer 409 ("already has CTO credited or claimed"). The e2e flows now use a
    different day per phone project and retry.
  - **Fixed (medium):** a claim that waited past its day's 3 months was 400 on approval and stuck in
    the queue; it's now a 409 that says to reject it, and the queue refreshes after any decision
    result, so a card decided or cancelled meanwhile doesn't linger.
  - **Fixed:** a failed reject keeps the dialog open with the reason and the error; a refused cancel
    refreshes to show the claim's real status; the leave empty state is hidden when the claims
    failed to load; a claim's bad id says "Unknown CTO claim".
  - **Backlog #72:** claim lists aren't paged; shared rate-limit buckets; a single HR admin (#26).
    Claim decisions live in `cto_claims` and `cto_credits`, not `audit_log` (which needs a leave
    request): TASK-048 shows them to HR.

## EPIC-5 · TASK-048 — spend CTO only once earned, and audit it end to end (2026-12-08)

Decisions (recommended, unattended): CTO opens on the request form and TASK-045's database stop-gap
is dropped in the same migration (1a); earn before use is one shared check, `assertCtoCovers`
(`allocateCto` again), at submit with pending CTO counted as spoken for and again at approval
against approved leave only, each in its own transaction with the person's row locked — refused,
not warned (2a); HR's record is a "CTO credits" tab on the audit page — credits (granted or from an
approved claim) and rejected claims, the report's filters, keyset paging, a count in SQL, and its
own streamed CSV (3a). CTO leave itself is already in the decisions report.

- First run: three tests failed, all set-up mistakes in the tests (Maya's seeded credits covered the
  "used since" case; the audit read wasn't given the test connection); each fixed once. The first
  draft counted later pages' totals by loading every row — replaced with a SQL count before it ran.
- **Mutations 8/8:** no check at submit or at approval, pending not spoken for, a shortfall
  ignored, the wrong claims or order in the record, the employee filter ignored, the export open to
  everyone.
- Gates: 905 unit, 352 DB, 211 e2e (on a phone Maya requests CTO, Daniel approves, more than earned
  is a 400, and HR opens the CTO tab and downloads its CSV; the CTO page is in the page sweep).
- **EPIC-5 is complete on four stacked branches, unmerged.** Merge 045 → 046 → 047 → 048 together
  after the presentation: merging pushes six migrations to production. Re-date the seed's credits
  before demoing CTO.
- **Code review — one high, fixed.** Earn-before-use only asked whether the _new_ request was
  covered. Because credits go to leave in date order, an earlier-dated request could take a credit
  that a later one, already counted, relied on — two requests approved against one day of credit,
  with the balance never going negative to show it. `assertCtoCovers` now compares the days nothing
  covers across all of the person's CTO leave, with and without the new one, and refuses if any
  leave loses cover. A DB test runs the reviewer's exact sequence (submit and approval), and putting
  back the old check fails it. **Fixed (medium):** the request form said "You can still submit" for
  CTO over the balance; CTO now says more than earned is refused. Confirmed: CTO leave decisions stay
  in the decisions report (it doesn't filter by type); `/audit/cto` is HR-only through the `/audit`
  rule. Gates after the fixes: 906 unit, 353 DB, 211 e2e.
- **Final check before the summary (a second opinion):** two ACs written as "Done" weren't fully
  met. TASK-048 AC4 promised the tablet/desktop sweep covers the Credit CTO dialog and a claim
  card — the global setup now seeds a pending claim, and the sweep opens the dialog read-only (two
  older tests that pressed the first "Reject" now pick a leave card). TASK-047 AC4 ("same tabs and
  counts") is **partial**: decided claims aren't on the Decided tab (#73); TASK-046 AC3 stays
  partial (#71). The CSV says so. HANDOFF has the merge plan: one PR from TASK-048's branch.
  Preview deployments can't reach the real database (`DATABASE_URL` is production-only, runbook
  step 7). Final gates on TASK-048: 906 unit, 353 DB, 215 e2e.

## Fix: "Something went wrong" on Sign out (2026-12-08)

The owner saw "Something went wrong" sometimes on Sign out; Sentry (through our browser reporter)
had "An unexpected response was received from the server" on `/dashboard`. Sign out was a server
action, which posts to the current page — so once the session had ended (8 hours after sign-in, or
a second click), the proxy answered that POST with a redirect to `/login`, and the page couldn't
read it. Sign out is now a plain form post to `POST /api/auth/sign-out`: public (it only ever ends
the cookie's own session), same-origin only (the proxy's 403), and always a 303 to `/login`, with or
without a session and even when the database can't be reached. The `signOut` action is gone.

- A phone e2e test drops the session cookie on an open page and presses Sign out: with the old
  action it stays on `/dashboard`; now it lands on `/login`. Taking the route off the public paths
  fails the unit and proxy tests.
- Gates: 910 unit, 353 DB, 217 e2e.
- **Code review:** no high or medium findings. Fixed (low): the log said `sign-in`; a failed revoke
  is now reported to Sentry too; the route says why it skips `withErrorHandling` (a JSON error is
  what a form can't show) and the rate limit (there may be no user); the test pins the cookie's
  `Path=/`. Confirmed: public but only ever ends the cookie's own session; no open redirect;
  `form-action 'self'` allows it; cross-site posts refused.

## EPIC-5 · TASK-049 — CTO email notifications (2026-12-08)

The owner merged EPIC-5 (PR #35) before the demo, then asked whether crediting, claiming and
deciding CTO should email people too. Decisions (recommended): three emails under ADR-E006's rules
(amendment 1) — a claim → its reviewer, a claim's decision → the claimant (use-by day when approved,
reason when not), a direct credit → the person credited; a claim's credit sends no second email, and
withdrawing a claim sends nothing. The reviewer query is now one shared `reviewersOf`, so leave and
CTO can't drift apart. No migration. Bundled at the owner's request: the CTO audit table's Days
column is a bare number, like its CSV, and so is the requests table's (My requests and Home share
it); the Balance page's CTO table keeps "1 day".

- First run green. Every lookup re-checks state after the commit (no "new claim" email once it's
  decided or cancelled; no decision email to a leaver).
- **Mutations 10/11:** no pending re-check, no leaver filter (claimant, credited person, reviewer),
  claim credits emailed twice, no HTML escaping, use-by on a rejection, a hook before the save or
  missing from either claim route. The one missed — letting a cancelled claim through the decided
  check — is equivalent: a cancelled claim has no decider (the table's shape check), so it was
  already null. The Days fix: putting "1 day" back fails its test.
- **Validate:** the three hooks were only exercised through the routes' mocks; `tests/mailer.test.ts`
  now sends each one through the real hook (both reviewers emailed, "nobody to notify" warned, a
  failed lookup logged by id and reported, nothing without SMTP). Sending one reviewer only, or the
  wrong email kind, fails it.
- Gates: 920 unit, 362 DB, 215 e2e.
- **Code review:** no high or medium findings. Confirmed: `reviewersOf` is the queues' rule (same
  SQL text, so the leave emails are unchanged); the `guarded`/`safely` refactor keeps the order and
  log fields; a claim's credit is joined by its unique `claim_id`; every value is escaped; ISO dates
  format without a time-zone shift; the bare-number Days keeps its "Days" label on phone cards. Low,
  no change: an approved claim without a credit can't exist (same transaction), and the
  reviewer-who-left case is already the DB test (Daniel left, Maya's `manager_id` still his).

## EPIC-4 · TASK-050 — add a whole Calendar tab to a calendar app (2026-12-08)

The owner found per-request "Add to calendar" (TASK-044) too much work for a year of leave and
asked for one export from the Calendar page, managers' team tab included (they can already download
a report's file one at a time). Recorded as backlog #74, then built as one task. Decisions
(recommended): approved leave from today (Manila) on, capped at 500 events (1a);
`GET /api/calendar/export?view=mine|team`, the tab resolved from the session's role (2a); the
existing `calendar` rate limit, so no migration (3a); a secondary button with a hint above the
month (4a); TASK-044's UIDs, so Apple Calendar updates instead of copying (5a).

- Apply: `ics.ts` split into shared event lines plus `calendarIcs`; the per-request file was proved
  byte-identical against `HEAD`'s code on awkward inputs (pattern 8z). `getCalendarExport` is new in
  `team.ts`, scope in the WHERE per tab, leavers out as on the calendar. Deviations, flagged: the
  button has its own row (three buttons in the month row wrap badly at 320 px), and the download
  e2e is in `mobile.spec.ts` beside TASK-044's.
- First run green. **Mutations 10/10:** a leaver in a manager's team, pending, deleted or past leave
  exported, HR's tab org-wide, no limit, the view taken from the URL, no rate limit, new UIDs per
  export, the reason in the file.
- Gates: 939 unit, 369 DB, 221 e2e (production build as `leavetrack_app`).
- Backlog: #74 step 1 done; step 2 (a subscribed feed) stays open under #74.
- **Code review — no high or medium findings.** Fixed (low): an export at the 500 cap now logs
  `calendar.export_at_limit`, so a cut-off file is visible; the DB test checks the default "today"
  is Manila's at 17:00 UTC, and renders the real rows to prove no reason or decision note gets in.
  No change (low): a team file carries each person's name and leave type into the calendar app, as
  TASK-044's file and the on-screen calendar already do; the export shares the 30-an-hour
  `calendar` limit with single downloads. Gates after the fixes: 940 unit, 371 DB, 221 e2e.

## EPIC-4 · TASK-051 — the bulk rate's yearly equivalent (2026-12-08)

The owner noticed that setting one rate for many people on Policies showed no "= N days a year",
unlike the single edit (TASK-042). Decisions (recommended): the figure as the field's hint, through
FormField so it's announced (1a); nothing while the rate isn't valid (2a). Display only: saving is
unchanged.

- Apply: the bulk "Days per month" field shows `perYear(rate)`, the single edit's own expression.
  A hint makes that field taller, and the bar was `sm:items-end`, so its count and buttons are now
  offset to the inputs' line (`sm:items-start`, `sm:mt-7` / `sm:mt-9.5` for the 20 px label, 6 px gap
  and 44 px input). This also keeps them in line when an error shows. Flagged: the offsets follow
  those sizes.
- First run green. **Mutations 3/3:** no hint, a figure for an invalid rate, the monthly figure.
- Browser audit (a temporary spec, deleted): every control's centre within 0 px of the input's at
  768, 1024 and 1440, light and dark; buttons 40 px. Phone e2e: the bar at 320/375 with touch
  targets and axe.
- Gates: 941 unit, 223 e2e (production build as `leavetrack_app`); no server or SQL change.
- **Code review — no high or medium findings; the three low ones fixed.** Editing the bulk rate
  now clears its old error, so a stale "Enter a rate" never sits beside the yearly figure (a test,
  and removing the fix fails it). Between 640 and 767 px the bar wrapped and left a gap above the
  buttons: the two fields now shrink (`sm:min-w-28 sm:max-w-40 sm:flex-1`) and everything stays on
  one line, audited at 640, 700, 767, 768, 1024 and 1440. The offsets' assumptions (20 px label,
  6 px gap, 44 px input, 40 px buttons) are written beside them. Gates after the fixes: 942 unit.

## EPIC-4 · TASK-052 — preview and run next month's accrual early, for the demo (2026-12-08)

The owner wanted to show live that a rate change reaches balances, and asked for a button that runs
`accrueOnce`. Advised against it — `accrueOnce` alone skips the ledger, so every press would add a
month for good — and built the guarded version instead. Decisions (recommended): a read-only
preview first (1a); always the month after the current one, so a second press shows the guard (2a);
its own rate limit, 3 an hour, with a migration (3a); no Sentry check-in (4a); logged, ledger
unchanged (5a); off unless `DEMO_TOOLS=true` (6a).

- Apply: `accrueOnce`'s "who accrues what" became one shared SQL fragment used by the run and the
  preview, so the preview can't drift. `runEarlyAccrual` is just `runMonthlyAccrual` for next
  month. The preview counts the months a run would catch up first. Deviations, flagged: the
  shared types moved to `lib/types/domain.ts` (a client component must not import `lib/data/`), and
  AC1's "404 for everyone" was reworded — `/api/ops` is HR-only at the proxy, so others get 403
  before the route; HR gets 404.
- **Mutations 11/11** after one fix: letting Unpaid accrue first slipped through the new tests —
  their data had no Unpaid policy, so "never Unpaid" checked nothing. The test now gives Maya one.
  The others: leavers accruing, the preview ignoring catch-up, running this month instead of next,
  a looser limit, no flag, not HR only, no limit, no body check, Run offered on a claimed month,
  no page refresh.
- Real run in the browser (a temporary spec, deleted): preview → Run → "January 2027 accrued", the
  page refreshes to "Last accrual: January 2027"; preview again says it's accrued and offers no
  Run; a second POST is `accrued: false`.
- Gates: 957 unit, 379 DB, 223 e2e (production build as `leavetrack_app`, the tool on).
- For the owner after merge: runbook step 13 (`DEMO_TOOLS=true` in Vercel, redeploy).
- **Code review — no high or medium findings.** Confirmed: nothing changes a balance outside the
  ledger claim, `accrueOnce`'s SQL is unchanged, the preview's maths matches the run, and the
  route's order and limits are right. Fixed (low): the preview reads in one read-only snapshot; it
  says when a run would refuse (more than 12 missed months) and offers no Run; it says when its
  list is cut off; the card shows the first 50 balances with a count; Preview and Run can't overlap
  (a stale preview could offer Run again); the comments say the flag-off 404 is for HR. No change
  (low): the read-only preview has no rate limit. Gates after the fixes: 960 unit, 381 DB, 223 e2e.
