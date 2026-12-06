# Backlog — LeaveTrack

Deferred work and known gaps. **This file is the single list of open items**; retros in
`knowledge/retros/` keep the history (decisions, validation results, code-review notes) and point here.

How to use it:

- IDs are permanent. Add new items with the next number (`#31`, …). Code-review items keep their `R`
  prefix. Never renumber.
- Each item says where it came from and, if known, which task should pick it up.
- When an item is done, move it to **Resolved** with the task or commit that closed it.
- `/validate` and `/code-review` add their `[BACKLOG]` items here.

Last updated: 2026-12-06 (EPIC-3 planned). Next: #57.

## Scheduled with a task

EPIC-3 (`docs/dev-tasks/epic-3-polish-tasks.csv`) schedules these; each stays in its section below
until its task closes it:

| Task     | Items                  | What                                       |
| -------- | ---------------------- | ------------------------------------------ |
| TASK-027 | #45, #17 (rate limits) | Sign-in and API abuse limits               |
| TASK-028 | #17 (body size)        | API hardening against the OWASP API Top 10 |
| TASK-029 | #2                     | Stricter Content-Security-Policy (nonces)  |
| TASK-030 | #18, #30               | Graceful database outage                   |
| TASK-031 | #43                    | Prune old sessions and sign-in attempts    |
| TASK-032 | #52                    | Track browser errors (optional)            |
| TASK-033 | #4, #36                | Wider e2e coverage and a faster CI         |

## Security & hardening

| ID  | Item                                                                                                                                                                                                                                                                                                                                                                                                               | From                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| #49 | **Escape formula-like cells in any future export.** Staff names come from HR's CSV and may start with `=`, `+`, `-` or `@`. Nothing exports data today; if a staff or audit export (CSV/XLSX) is added, prefix such cells with `'` so a spreadsheet doesn't run them as formulas.                                                                                                                                  | TASK-020 review                                                                                                           |
| #45 | **Anyone can lock a colleague out of sign-in.** The limits are per email only: 3 code requests or 5 wrong codes for someone's address block their sign-in for 15 minutes, with no sign-in needed. Every request also writes a `sign_in_attempts` row (see #43). Decide with #17/#42: add a per-IP limit (Vercel's `x-forwarded-for`), let a correct code through a send-only lock, and alert on repeated lockouts. | TASK-019 review                                                                                                           |
| #17 | **Request body limits / rate limiting** on `POST /api/leave-requests` (and the decision endpoint). Vercel caps bodies at 4.5 MB; add a size check and per-user rate limit with real auth.                                                                                                                                                                                                                          | TASK-011 Sign-in attempts are capped since TASK-019 (3 codes / 5 wrong codes per email per 15 min); the API itself isn't. | Review 1 |
| #2  | **Nonce-based CSP.** `script-src` still allows `'unsafe-inline'` for Next's bootstrap scripts. Move to per-request nonces in `proxy.ts` (all pages are dynamic).                                                                                                                                                                                                                                                   | Day 0                                                                                                                     |

## Reliability & operations

| ID  | Item                                                                                                                                                                                                                                                                                                                                                                   | From     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| #52 | **Browser errors aren't tracked.** Only server errors reach Sentry (ADR-E005). A client component that throws shows Next's error boundary and nobody hears of it. A real launch would add the browser SDK (with source maps and a CSP `connect-src` for Sentry's ingest host), scrubbing like the server reporter.                                                     | TASK-023 |
| #53 | **The test-error button has no per-user limit.** HR only, and reporting is capped app-wide (the same error once per 30s, 30 reports a minute), so it can't spend the quota quickly. Add a per-user limit (like sign-in's) only if it's ever misused.                                                                                                                   | TASK-023 |
| #54 | **Load-test a real staging project before a real launch.** TASK-024 measured a local production build (p95 13 ms at 800 staff); Vercel cold starts and Supabase Free's pooler client limit (5 connections per instance × instances) weren't measured. With a staging Supabase + Vercel project, run `tests/load/scenario.js` against it and size the pool to the plan. | TASK-024 |
| #55 | **A failed notification email is lost.** Emails are sent once, after the response (ADR-E006); Gmail being down means no email (the action itself is safe, and the in-app queue shows it). A real launch: a `notifications` outbox row written in the action's transaction, sent and retried by a job.                                                                  | TASK-025 |
| #56 | **Nobody can turn notification emails off.** Everyone gets both emails. Add a per-person preference (and a digest for HR) if a real organisation wants it.                                                                                                                                                                                                             | TASK-025 |
| #43 | **Prune old sessions and sign-in attempts.** `sessions` and `sign_in_attempts` grow without bound. Neither is a decision record (BR-04 doesn't apply): a scheduled job (like accrual) can delete expired/revoked sessions after 30 days and attempts after 1 day. Needs a delete path the no-delete guards don't cover (they don't: these tables have none).           | TASK-019 |
| #18 | **Database unreachable → 500, not 503.** A configured-but-down database surfaces as `INTERNAL`. Map connection errors to `SERVICE_UNAVAILABLE` in `withErrorHandling` (and `loadOrError`).                                                                                                                                                                             | TASK-011 |
| #30 | **DB down slows every manager/HR page** — the layout badge waits for the failed connection. Fix with #18: short connect timeout, or skip the badge after the first failure.                                                                                                                                                                                            | TASK-013 |
| #1  | **ESLint 10 peer warnings.** `eslint-config-next@16.4.6` plugins declare `eslint ≤ 9` peers; `npm ci` prints `ERESOLVE overriding peer dependency` but lint runs clean. Drop the override when upstream updates.                                                                                                                                                       | Day 0    |
| #12 | **`db:seed:generate` uses POSIX env syntax** (`UPDATE_SEED=1 …`), so it won't run in Windows `cmd`. Switch to `cross-env` or a node script if Windows contributors join.                                                                                                                                                                                               | TASK-010 |
| #36 | **CI builds the app twice.** The `quality` job runs `npm run build`, and the `e2e` job builds again in Playwright's `webServer`. Share the `.next` output as an artifact, or move the build into the `e2e` job only. Costs CI time, not correctness.                                                                                                                   | TASK-016 |

## Testing

| ID  | Item                                                                                                                                                                                                                                                                                                                                             | From     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| #4  | **Automated UI regression — partly done.** Since TASK-016, `npm run test:e2e` (Playwright + axe, CI job `e2e`) covers the submit form, balance, dashboard and My requests on 320/375px phones. Still ad hoc (a one-off browser script at each /validate): every other page, tablet/desktop widths, dark mode. Extend the e2e suite page by page. | Day 0    |
| R7  | **No-hard-delete scan misses** dynamic table names and query-builder `.delete()`. DB guard tests depend on seed rows from an earlier test (they fail, not false-pass, alone).                                                                                                                                                                    | Review 1 |

## Data & API

| ID  | Item                                                                                                                                                                                                                                                                                                                                                                                                                                            | From     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| #47 | **An email change makes a new person.** The staff import matches on email, so a changed address shows as one leaver plus one new person: the new account has no history, balances or policies from the old one. Add an `old_email` column (or a rename action) if HR changes addresses.                                                                                                                                                         | TASK-020 |
| #48 | **No database backstop for the org chart.** The import checks that managers are active managers or HR admins and that manager chains don't loop, but only in code — it is the only writer of `users` today. Add a deferred constraint trigger if anything else ever writes `users`.                                                                                                                                                             | TASK-020 |
| #34 | **Actor's role at the time.** The audit report shows each actor's _current_ role (`users.role`). If Legal needs the role when they acted, record it in `audit_log` (migration + ADR).                                                                                                                                                                                                                                                           | TASK-015 |
| #23 | **Leave-type order relies on seeded IDs** (`order by leave_types.id`). Add a `sort_order` column (or order by name) when HR can create leave types.                                                                                                                                                                                                                                                                                             | TASK-012 |
| #25 | **`getMyRequests({ limit: 0 })` returns everything.** No caller passes 0; validate `limit >= 1` if it is ever exposed through the API.                                                                                                                                                                                                                                                                                                          | TASK-012 |
| #29 | **Approvals page counts pending twice** (layout badge + page query). Two cheap queries; only share them if the page gets heavier.                                                                                                                                                                                                                                                                                                               | TASK-013 |
| R6  | **Seed uses `on conflict (id)` only**; an email or `(user_id, leave_type_id)` collision aborts a re-run. Use bare `on conflict do nothing` and update the seed-sync regex.                                                                                                                                                                                                                                                                      | Review 1 |
| #41 | **Changing `leave_types.tracks_balance` isn't guarded.** Turning it off for a type with balance rows leaves rows the `guard_balance_type` trigger would now refuse (and that decisions/accrual stop updating); turning it on leaves everyone without a row until the next accrual or approval. Leave types are seeded reference data and nothing in the app edits them. If HR ever gets to configure types: a trigger or a migration procedure. | TASK-018 |

## UI & UX

| ID  | Item | From |
| --- | ---- | ---- |

## Decisions pending

| ID  | Item                                                                                                                                                                                                                                                                                                                                                                                    | From            |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| #46 | **Pre-create Supabase accounts and turn `shouldCreateUser` off?** Today the first code request creates the person's Supabase Auth user (gated: only for a `users` row), so the project's "Allow new users to sign up" must stay on, and a leaver keeps a Supabase identity. Option: create (and delete) Supabase users from the import, then send codes with `shouldCreateUser: false`. | TASK-019 review |
| #10 | **`graphify-out/`** — decide whether the generated graph is committed (its cache is gitignored).                                                                                                                                                                                                                                                                                        | Day 0           |
| #50 | **What a real launch needs beyond the showcase** (ADR-LeaveTrack-E004). A domain and an email provider with SPF/DKIM instead of Gmail SMTP; paid tiers so the Supabase project never pauses and Vercel's terms allow commercial use; Supabase Auth rate limits sized for ~800 staff (#42); a staging project for previews.                                                              | TASK-021        |
| #51 | **Prorate a mid-month rate change?** Today a new rate applies from the next accrual on the 1st, whole months only (TASK-022, ARCH open question answered). If HR wants part-month fairness (a promotion on the 15th), add proration to the accrual job — it would need the change date per person.                                                                                      | TASK-022        |

## Resolved

| ID    | Item                                                                                                                                                               | Closed by             |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------- |
| #37   | Real-phone check on an iPhone 15 (Safari, live site): date picker, bottom nav above the home bar, Menu → Sign out, status tabs in a 2×2 grid, the reject dialog    | TASK-026              |
| #24   | My requests: tab counts come from SQL and a failed load shows no count (TASK-024); a test proves it                                                                | TASK-026              |
| #28   | Approvals: a queue that fails to load shows its tab with no count, never a false 0                                                                                 | TASK-026              |
| #32   | The reject dialog opens with focus in the reason field and returns focus to Reject                                                                                 | TASK-026              |
| #35   | Error messages read right: "your balance", "the audit report" (callers pass the phrase)                                                                            | TASK-026              |
| #31   | Email notifications: the approver on submit, the employee on a decision, over SMTP after the commit (ADR-LeaveTrack-E006)                                          | TASK-025              |
| #22   | My requests and the audit report are paged with a keyset cursor (20 / 100 a page), counts from SQL, with a matching index; the 500 cap is gone                     | TASK-024              |
| #38   | Missed accrual months are caught up by the next successful run, each with its own ledger row, in one transaction (ADR-E002 amendment 6), and reported to Sentry    | TASK-023              |
| #40   | Kept all-or-nothing: a failed run alerts at once (Sentry check-in `error`); with rates capped at 5/month (TASK-022) a balance can't realistically overflow         | TASK-023              |
| #26   | Two HR admins exist in production (created by the runbook's step 5; the import keeps at least 2)                                                                   | TASK-021              |
| #39   | `CRON_SECRET` set in Vercel Production; the first manual run accrued December (24 balances)                                                                        | TASK-021              |
| #42   | Showcase: Gmail SMTP and raised Supabase Auth rate limits (a real launch: #50)                                                                                     | TASK-021              |
| R5    | The app connects as `leavetrack_app`: owns nothing, per-table grants, no DELETE/TRUNCATE on retained tables                                                        | TASK-021              |
| R8    | `npm audit` is its own non-required CI job; db-push shows a `--dry-run` before applying                                                                            | TASK-021              |
| #44   | A leaver's sessions are revoked by the import, and `findSession` refuses anyone with `deactivated_at`                                                              | TASK-020              |
| #9    | `supabase start` with `supabase/config.toml` verified on CLI 3.3.0: every migration and the seed apply; auth and Mailpit run (`[inbucket]` → `[local_smtp]` fixed) | TASK-019              |
| #33   | Two sources of a role — the session now reads the role from `users` on every request (ADR-E003)                                                                    | TASK-019              |
| #11   | CI `db-test` job confirmed on GitHub: the first run (push of `main`) was green, every job                                                                          | GitHub CI, 2026-11-28 |
| #7    | ADR-LeaveTrack-E002 accepted with amendments (upsert, ledger columns, GET for cron, daily); A1–A5 reviewed as they stand                                           | TASK-017              |
| #3    | Date input locale — decided: native date inputs (device picker and locale); displayed dates en-GB                                                                  | TASK-016              |
| #5    | BottomNav centring — employees get a Menu tab, so New is centred for every role                                                                                    | TASK-016              |
| #21   | "0 days" vs "no policy" — the policies page reads Postgres and shows "No policy assigned"                                                                          | TASK-015              |
| #27   | HR dashboard org panel is real (pending across all teams, decided this month, audit records)                                                                       | TASK-015              |
| #13   | HR decides requests from people with no manager                                                                                                                    | TASK-014              |
| #14   | No self-approval — enforced by the decision scope and the `guard_decision` trigger                                                                                 | TASK-014              |
| #15   | Approval decrements by the stored `leave_requests.days`                                                                                                            | TASK-014              |
| R4    | DB guard on status transitions and the decider (`guard_decision` trigger)                                                                                          | TASK-014              |
| #6    | Time-relative mock data — "Out this week" is real since TASK-013; the rest moved to #27                                                                            | TASK-013 (b15c143)    |
| #8    | Working-day rule — calendar days with half days                                                                                                                    | TASK-011 (ec55d8d)    |
| #19   | Pre-submit balance warning read mock balances                                                                                                                      | TASK-012 (a7b6375)    |
| #20   | Dashboard mixes real and mock data — only the HR org panel is left, tracked as #27                                                                                 | TASK-013 (b15c143)    |
| R1–R3 | Forged mock cookie, open redirect, mock auth on by default in unlabelled prod builds                                                                               | 9f11de9               |
| C1–C3 | TASK-011 review: 403 for missing account, form reset, `FOR NO KEY UPDATE` lock                                                                                     | 927afa3               |

## Notes (no action)

- **#16 One `next dev` per folder.** Next 16 refuses a second dev server in the same directory. For a
  parallel smoke test use `npm run build && APP_ENV=development npx next start -p <port>`; two local
  servers share `localhost` cookies, so drive them one at a time.
