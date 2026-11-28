# Backlog — LeaveTrack

Deferred work and known gaps. **This file is the single list of open items**; retros in
`knowledge/retros/` keep the history (decisions, validation results, code-review notes) and point here.

How to use it:

- IDs are permanent. Add new items with the next number (`#31`, …). Code-review items keep their `R`
  prefix. Never renumber.
- Each item says where it came from and, if known, which task should pick it up.
- When an item is done, move it to **Resolved** with the task or commit that closed it.
- `/validate` and `/code-review` add their `[BACKLOG]` items here.

Last updated: 2026-11-28 (EPIC-2 planned). Next: #42.

## Scheduled with a task

EPIC-2 (`docs/dev-tasks/epic-2-production-readiness-tasks.csv`) picks these up.

### TASK-021 — production environment

| ID  | Item                                                                                                                                                                                                                                                                                                                                                                                               | From     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| R5  | **App connects as the table owner**, which can disable triggers or set `session_replication_role=replica`. Use a dedicated non-owner role and revoke UPDATE/DELETE/TRUNCATE on `audit_log`. Deferred to Day 1 DB setup (decision 2026-11-26).                                                                                                                                                      | Review 1 |
| #26 | **Sole HR admin's own leave has no reviewer.** With one `hr_admin` and no manager, their request is in nobody's queue. Decided 2026-11-26: documented in AGENTS.md (production needs ≥ 2 HR admins); no self-approval. Revisit if HR wants a different route (e.g. a named reviewer).                                                                                                              | TASK-013 |
| #39 | **Set `CRON_SECRET` before the first production deploy.** Add it (16+ characters, random) to the Vercel project's Production environment variables. Without it, every daily `/api/jobs/accrual` run returns 503 and **nothing accrues** (fails closed, TASK-017). After deploying, check the first run in Vercel's Cron Jobs log. Rotate it like any other secret (update Vercel; no code change). | TASK-017 |

### TASK-023 — monitoring and alerting

| ID  | Item                                                                                                                                                                                                                                                                                                                                                                                                                                            | From            |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| #38 | **Missed accrual months aren't caught up.** The job accrues only the current month (ADR-E002 amendment 5). If no run succeeds for a whole month, it logs a warning and returns `previousPeriodMissing: true`, but that month is never added. Decide: catch up in the next run, or an HR adjustment. Alert on the warning once monitoring exists.                                                                                                | TASK-017        |
| #40 | **One bad balance blocks the month's accrual for everyone.** The run is all-or-nothing, so a single failing row (e.g. a balance past `numeric(6,2)`'s 9999.99) rolls it back for every employee; it then fails (500) daily for the rest of the month, and with #38 the month is lost. Only the Vercel cron log shows it. Decide: alert on accrual failures (with monitoring), and/or skip and report bad rows instead of rolling back everyone. | TASK-017 review |

### TASK-024 — performance and scale check

| ID  | Item                                                                                                                                                                                                                                    | From     |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| #22 | **No pagination on My requests.** `getMyRequests` returns every non-deleted request; add `limit`/cursor paging before HR-scale lists reuse it. The audit report is capped at the newest 500 (TASK-015); page it with the same approach. | TASK-012 |

## Security & hardening

| ID  | Item                                                                                                                                                                                                                                                                                                                                                        | From            |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| #2  | **Nonce-based CSP.** `script-src` still allows `'unsafe-inline'` for Next's bootstrap scripts. Move to per-request nonces in `proxy.ts` (all pages are dynamic).                                                                                                                                                                                            | Day 0           |
| #17 | **Request body limits / rate limiting** on `POST /api/leave-requests` (and the decision endpoint). Vercel caps bodies at 4.5 MB; add a size check and per-user rate limit with real auth.                                                                                                                                                                   | TASK-011        |
| #33 | **Two sources of a user's role.** The `guard_decision` trigger checks the decider's `users.role` (database); the app scopes by the session role. They agree today (mock users are seeded with matching roles). When Day 1 auth replaces the session, derive the role from `users` — or test that the two match — so the API and the trigger can't disagree. | Review TASK-014 |

## Reliability & operations

| ID  | Item                                                                                                                                                                                                                                                 | From     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| #18 | **Database unreachable → 500, not 503.** A configured-but-down database surfaces as `INTERNAL`. Map connection errors to `SERVICE_UNAVAILABLE` in `withErrorHandling` (and `loadOrError`).                                                           | TASK-011 |
| #30 | **DB down slows every manager/HR page** — the layout badge waits for the failed connection. Fix with #18: short connect timeout, or skip the badge after the first failure.                                                                          | TASK-013 |
| #9  | **Supabase CLI 3.3.0 vs `supabase/config.toml`.** Migrations are verified on Postgres 17 directly, but `supabase start` with this config hasn't been run.                                                                                            | Day 0    |
| R8  | **CI:** `npm audit` in the required job can block every merge/deploy — move it to a separate or scheduled job. Add `supabase db push --dry-run` before the production push.                                                                          | Review 1 |
| #1  | **ESLint 10 peer warnings.** `eslint-config-next@16.4.6` plugins declare `eslint ≤ 9` peers; `npm ci` prints `ERESOLVE overriding peer dependency` but lint runs clean. Drop the override when upstream updates.                                     | Day 0    |
| #12 | **`db:seed:generate` uses POSIX env syntax** (`UPDATE_SEED=1 …`), so it won't run in Windows `cmd`. Switch to `cross-env` or a node script if Windows contributors join.                                                                             | TASK-010 |
| #36 | **CI builds the app twice.** The `quality` job runs `npm run build`, and the `e2e` job builds again in Playwright's `webServer`. Share the `.next` output as an artifact, or move the build into the `e2e` job only. Costs CI time, not correctness. | TASK-016 |

## Testing

| ID  | Item                                                                                                                                                                                                                                                                                                                                             | From     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- |
| #4  | **Automated UI regression — partly done.** Since TASK-016, `npm run test:e2e` (Playwright + axe, CI job `e2e`) covers the submit form, balance, dashboard and My requests on 320/375px phones. Still ad hoc (a one-off browser script at each /validate): every other page, tablet/desktop widths, dark mode. Extend the e2e suite page by page. | Day 0    |
| R7  | **No-hard-delete scan misses** dynamic table names and query-builder `.delete()`. DB guard tests depend on seed rows from an earlier test (they fail, not false-pass, alone).                                                                                                                                                                    | Review 1 |

## Data & API

| ID  | Item                                                                                                                                                                                                                                                                                                                                                                                                                                            | From     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| #34 | **Actor's role at the time.** The audit report shows each actor's _current_ role (`users.role`). If Legal needs the role when they acted, record it in `audit_log` (migration + ADR).                                                                                                                                                                                                                                                           | TASK-015 |
| #23 | **Leave-type order relies on seeded IDs** (`order by leave_types.id`). Add a `sort_order` column (or order by name) when HR can create leave types.                                                                                                                                                                                                                                                                                             | TASK-012 |
| #25 | **`getMyRequests({ limit: 0 })` returns everything.** No caller passes 0; validate `limit >= 1` if it is ever exposed through the API.                                                                                                                                                                                                                                                                                                          | TASK-012 |
| #29 | **Approvals page counts pending twice** (layout badge + page query). Two cheap queries; only share them if the page gets heavier.                                                                                                                                                                                                                                                                                                               | TASK-013 |
| R6  | **Seed uses `on conflict (id)` only**; an email or `(user_id, leave_type_id)` collision aborts a re-run. Use bare `on conflict do nothing` and update the seed-sync regex.                                                                                                                                                                                                                                                                      | Review 1 |
| #41 | **Changing `leave_types.tracks_balance` isn't guarded.** Turning it off for a type with balance rows leaves rows the `guard_balance_type` trigger would now refuse (and that decisions/accrual stop updating); turning it on leaves everyone without a row until the next accrual or approval. Leave types are seeded reference data and nothing in the app edits them. If HR ever gets to configure types: a trigger or a migration procedure. | TASK-018 |

## UI & UX

| ID  | Item                                                                                                                                                                                                                                                                                                                       | From          |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| #24 | **Tab counts show 0 when a list fails to load** — My requests (#24) and Approvals (#28). Next to the error alert it reads like an empty list. Hide counts (or tabs) in the error state; fix both together.                                                                                                                 | TASK-012, 013 |
| #28 | See #24 (Approvals tabs).                                                                                                                                                                                                                                                                                                  | TASK-013      |
| #32 | **Reject dialog opens with focus on its first button**, not the required reason field, so keyboard users Tab once more before typing. Focus the textarea when the dialog opens.                                                                                                                                            | TASK-014      |
| #35 | **"Your" in org-wide error messages.** `loadOrError` says "…so your audit report / leave policies / organisation summary can't be shown". Fine for personal data, odd for HR's org-wide pages. Let callers pass the full phrase (or an owner word).                                                                        | TASK-015      |
| #37 | **Real-phone check of the TASK-016 mobile pass.** The e2e and /validate audit emulate iPhone-sized Chromium only. On a real iPhone (Safari) and an Android phone, with `npm run dev`: the native date picker on Request leave, the bottom nav clearing the home indicator (safe-area inset), and Menu → drawer → Sign out. | TASK-016      |

## Decisions pending

| ID  | Item                                                                                                                                                                                                                                                                                      | From     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| #10 | **`graphify-out/`** — decide whether the generated graph is committed (its cache is gitignored).                                                                                                                                                                                          | Day 0    |
| #31 | **Real notifications.** US-01/US-03 say the manager / employee "is notified"; today that means the queue, My requests and the audit log (no email — the architecture has no mail service). The `leave_request.submitted` / `leave_request.decided` log events are the hook. Needs an ADR. | TASK-014 |

## Resolved

| ID    | Item                                                                                                                     | Closed by             |
| ----- | ------------------------------------------------------------------------------------------------------------------------ | --------------------- |
| #11   | CI `db-test` job confirmed on GitHub: the first run (push of `main`) was green, every job                                | GitHub CI, 2026-11-28 |
| #7    | ADR-LeaveTrack-E002 accepted with amendments (upsert, ledger columns, GET for cron, daily); A1–A5 reviewed as they stand | TASK-017              |
| #3    | Date input locale — decided: native date inputs (device picker and locale); displayed dates en-GB                        | TASK-016              |
| #5    | BottomNav centring — employees get a Menu tab, so New is centred for every role                                          | TASK-016              |
| #21   | "0 days" vs "no policy" — the policies page reads Postgres and shows "No policy assigned"                                | TASK-015              |
| #27   | HR dashboard org panel is real (pending across all teams, decided this month, audit records)                             | TASK-015              |
| #13   | HR decides requests from people with no manager                                                                          | TASK-014              |
| #14   | No self-approval — enforced by the decision scope and the `guard_decision` trigger                                       | TASK-014              |
| #15   | Approval decrements by the stored `leave_requests.days`                                                                  | TASK-014              |
| R4    | DB guard on status transitions and the decider (`guard_decision` trigger)                                                | TASK-014              |
| #6    | Time-relative mock data — "Out this week" is real since TASK-013; the rest moved to #27                                  | TASK-013 (b15c143)    |
| #8    | Working-day rule — calendar days with half days                                                                          | TASK-011 (ec55d8d)    |
| #19   | Pre-submit balance warning read mock balances                                                                            | TASK-012 (a7b6375)    |
| #20   | Dashboard mixes real and mock data — only the HR org panel is left, tracked as #27                                       | TASK-013 (b15c143)    |
| R1–R3 | Forged mock cookie, open redirect, mock auth on by default in unlabelled prod builds                                     | 9f11de9               |
| C1–C3 | TASK-011 review: 403 for missing account, form reset, `FOR NO KEY UPDATE` lock                                           | 927afa3               |

## Notes (no action)

- **#16 One `next dev` per folder.** Next 16 refuses a second dev server in the same directory. For a
  parallel smoke test use `npm run build && APP_ENV=development npx next start -p <port>`; two local
  servers share `localhost` cookies, so drive them one at a time.
