# Retro — Day 0 scaffold VALIDATE (2026-11-24)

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

1. **ESLint 10 peer warnings.** `eslint-config-next@16.4.6` bundles `eslint-plugin-import`, `jsx-a11y` and
   `react`, which declare `eslint ≤ 9` peers. `npm ci` prints `ERESOLVE overriding peer dependency`, but lint
   runs clean. Drop the override once eslint-config-next ships ESLint-10 peers; fallback is pinning `eslint@9.39.5`
   (marked deprecated).
2. **Nonce-based CSP.** `script-src` still allows `'unsafe-inline'` for Next's bootstrap scripts. Move to
   per-request nonces in `proxy.ts` (all pages are dynamic already).
3. **Date input locale.** Native date pickers follow the browser locale (e.g. `mm/dd/yyyy`), while the app
   formats dates en-GB. Decide a locale strategy before launch.
4. **Automated UI regression.** The Day 0 audit ran via an ad-hoc Chrome DevTools script: 120 page loads,
   5 widths, light and dark, contrast, overflow, headings. Add Playwright + axe-core as a CI job so this
   doesn't regress.
5. **BottomNav centering.** The raised "New" tab is centered only for managers (5 tabs); employee and HR have
   4 tabs, so it sits off-center. Cosmetic.
6. **Time-relative mock data.** "Out this week" and "Decided this month" use the real clock against fixed
   fixtures, so they will go empty as time passes. Retires when Day 1 wires real data.
7. **Architecture sign-off.** ADR-LeaveTrack-E002 (Proposed) and migration additions A1–A5 need architect review.
8. ~~**Working-day rule.**~~ Resolved in TASK-011: calendar days with half days (see below).
9. **Supabase CLI 3.3.0 vs `supabase/config.toml`.** The migration was verified on Postgres 17 directly, but
   `supabase start` with this config hasn't been run. Verify on first Day 1 DB task.
10. **graphify-out/.** Decide whether the generated graph is committed (its cache is gitignored).

## Update — TASK-010 (2026-11-24)

- The "migration verified only by a manual run" risk is **resolved**: `npm run test:db` (CI job
  `db-test`) applies all migrations to a fresh Postgres 17 database and asserts the TASK-010 ACs.
- The seed generator moved out of a scratch script into `tests/support/seed-sql.ts`;
  `tests/seed-sync.test.ts` fails on drift.
- `accrual_runs` removed from the initial migration; it ships with TASK-017 after ADR-E002 acceptance.
- Backlog item 9 (`supabase start` with CLI 3.3.0 config) remains open.

## Backlog — TASK-010 VALIDATE (2026-11-24)

11. **CI `db-test` job not yet run on GitHub.** There's no remote or commit yet. It was verified locally
    against the same `postgres:17-alpine` image, and the YAML parses with `needs: [quality, db-test]` on
    `db-push`. Confirm on the first push.
12. **`db:seed:generate` uses POSIX env syntax** (`UPDATE_SEED=1 …`), so it won't run in Windows `cmd`.
    Fine for macOS/Linux/CI; switch to `cross-env` or a node script if Windows contributors join.

## Code review (2026-11-24) — after commit e774a5e

Fixed (security):

- **R1** A forged `mock-role` cookie was honoured in production. `getSession()` and `proxy.ts` now
  ignore it unless `isMockAuthEnabled()`.
- **R2** Open redirect via tab/newline in `?next=` (`/\t/evil.com` resolves to `//evil.com`).
  `safeRedirectPath` now rejects whitespace/control chars and verifies the resolved origin.
- **R3** Mock auth was on by default for unlabelled non-Vercel production builds. `APP_ENV` inference
  now fails closed (`NODE_ENV=production` means production), and staging must opt in.

Backlog:

- **R4** No DB guard on status transitions (approved→rejected, reset to pending), `decided_by = user_id`,
  or decider ≠ manager/HR. Fold into TASK-014 as a new migration (BEFORE UPDATE trigger).
- **R5** Owner role can disable triggers / use `session_replication_role=replica`. Connect the app as a
  dedicated non-owner role and revoke UPDATE/DELETE/TRUNCATE on `audit_log`. Fold into TASK-014 / Day 1 DB setup.
- **R6** Seed uses `on conflict (id)` only; email or `(user_id, leave_type_id)` collisions abort a re-run.
  Use bare `on conflict do nothing` and update the seed-sync regex.
- **R7** The no-hard-delete scan misses dynamic table names and query-builder `.delete()`. DB guard tests
  depend on seed rows from an earlier test (fail, not false-pass, if run alone with `-t`).
- **R8** CI: `npm audit` in the required job can block all merges and deploys, so move it to a separate or
  scheduled job. Add `supabase db push --dry-run` before the production push. The DB suite doesn't
  exercise Supabase-specific roles or the auth schema.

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

13. **TASK-013/014: HR approval path.** _Queue done in TASK-013; deciding is TASK-014._ Requests from users with no manager must appear in an HR queue
    and be decidable by `hr_admin` — today `/approvals` is manager-only (`ROUTE_ROLES`).
14. **TASK-014: no self-approval.** An HR admin must not decide their own request (another HR admin does).
15. **TASK-012/014: use `leave_requests.days`.** Balance and approval code must read the generated
    column, not recount dates. The mock selectors now use `countLeaveDays()` to match it.
16. **One `next dev` per folder.** Next 16 refuses a second dev server in the same directory; for a
    parallel smoke test use `npm run build && APP_ENV=development npx next start -p <port>`.
17. **Request body limits / rate limiting.** `POST /api/leave-requests` reads the whole JSON body and has
    no per-user rate limit. Vercel caps bodies at 4.5 MB; add a size check + rate limit with real auth.
18. **Database unreachable → 500, not 503.** A configured-but-down database surfaces as `INTERNAL`
    ("Something went wrong"). Map connection errors to `SERVICE_UNAVAILABLE` in `withErrorHandling`.
19. ~~**Pre-submit balance warning reads mock balances**~~ Resolved in TASK-012. Was: until TASK-012, so it can disagree with the
    server's warning (which is authoritative and shown after submitting). Retires with TASK-012.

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

20. **Dashboard mixes real and mock data** for managers and HR: their own panels are real, the team/org
    panels are mock until TASK-013 (approvals) and TASK-015 (audit/org stats).
21. **"0 days" vs "no policy".** A tracked type with no balance row reads as a real 0. If HR needs to spot
    unassigned policies, show "No policy assigned" on the HR policies page (TASK-015 or later).
22. **My requests has no pagination.** `getMyRequests` returns every non-deleted request; fine for a
    few years of one person's leave, but add `limit`/cursor paging before HR-scale lists reuse it.

## TASK-012 VALIDATE (2026-11-26)

- AC1/AC2 pass (DB tests, live API, browser). No BLOCKER/FIX NOW issues.
- Browser audit: 120 loads across all pages on real data + 80 loads of the four "my data" pages with no
  database (error alerts present everywhere) × 5 widths × light/dark — 0 issues.
- Mutation check: removing the user filter (both reads), the soft-delete exclusion, the pending-only
  rule, or "0 not null" each fails a specific DB test.

## Code review — TASK-012 (2026-11-26)

No findings. Minor notes, logged as backlog:

23. **Leave-type display order relies on seeded IDs.** `getBalanceSummaries` orders by `leave_types.id`;
    a type added later with a random UUID would sort arbitrarily. Add a `sort_order` column (or order by
    name) when HR can create leave types.
24. **My requests tab counts show 0 when the load fails.** The error alert is shown; hide the counts (or
    the tabs) in the error state.
25. **`getMyRequests({ limit: 0 })` returns everything.** No caller passes 0; validate `limit >= 1` if it is
    ever exposed through the API.

## TASK-013 decisions (product owner, 2026-11-26)

- **HR queue included:** HR reviews people with no manager (including managers), never their own request.
  `/approvals` and the nav item are open to `hr_admin`.
- **"Decided" = requests this approver decided** (`decided_by`), so history follows the decider across
  org-chart changes.
- **Manager dashboard tiles and the nav badge read Postgres.** The badge falls back to none if the
  database is missing or down — the layout never fails.
- **API:** `GET /api/leave-requests?scope=team[&view=pending|decided]` → `{ requests }`; employees get 403.

## Backlog — TASK-013

26. **Sole HR admin's own leave has no reviewer.** With one `hr_admin` and no manager, their request
    appears in nobody's queue. Options: assign HR a manager, or route to another HR admin (TASK-014).
27. **HR dashboard "Pending requests" tile is mock** (org-wide count) until TASK-015 — it can disagree with
    HR's real approvals badge.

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

28. **Approvals tab counts show 0 when the load fails** — same as #24, next to the error alert it reads like
    a genuinely empty queue. Fix both together: hide counts (or tabs) in the error state.
29. **Approvals page counts pending twice** — the layout badge and the page's pending query run separately.
    Two cheap queries; only worth sharing if the page gets heavier.
30. **DB down slows every manager/HR page** — the layout badge waits for the failed connection on each page.
    Covered by #18 (map connection errors to 503); add a short connect timeout or skip the badge when the
    first query fails.
