# Architecture Document — LeaveTrack v1.0

Traces to: `docs/prd/PRD-LeaveTrack-v1.0.md`

## Stack

- **Frontend/Backend:** Next.js 16 (App Router), TypeScript.
- **Database:** Postgres via Supabase.
- **Auth:** emailed 6-digit code via Supabase Auth, then an opaque database session — see `ADR-LeaveTrack-E003` (the Day 0 mock in `ADR-LeaveTrack-E001` is gone).
- **Deployment target:** Vercel (app), Supabase (managed Postgres).

Rationale: the team already runs Next.js + Supabase on other projects (fits nexus's Day 0 mock-auth-mock-data pattern directly); no NFR here demands anything heavier.

## Data Model

```
users            (id, name, email, role[employee|manager|hr_admin], manager_id nullable FK -> users.id,
                  deactivated_at nullable)                    -- leavers, TASK-020
leave_types      (id, name, tracks_balance boolean,          -- seeded: Vacation, Sick, Unpaid
                  credited boolean)                           -- + CTO (credited), TASK-045
leave_policies   (id, user_id FK, leave_type_id FK, accrual_per_month numeric)
leave_balances   (id, user_id FK, leave_type_id FK, balance numeric, updated_at)
leave_requests   (id, user_id FK, leave_type_id FK, start_date, end_date, reason,
                  status[pending|approved|rejected|cancelled], decided_by FK -> users.id nullable,
                  decided_at nullable, cancelled_by FK -> users.id nullable,
                  cancelled_at nullable, is_deleted boolean default false, created_at)
                                                              -- cancelled: TASK-036
audit_log        (id, leave_request_id FK, actor_id FK, action, occurred_at)
policy_changes   (id, user_id FK, leave_type_id FK, old_rate nullable, new_rate,
                  changed_by FK -> users.id, changed_at, source[edit|import])  -- TASK-022
staff_imports    (id, imported_by FK -> users.id, imported_at, file_sha256,
                  added, updated, reactivated, deactivated)   -- TASK-020
cto_credits      (id, user_id FK, days numeric [0.5 steps], worked_on date,
                  expires_on date generated [worked_on + 3 months], reason,
                  granted_by FK -> users.id, claim_id nullable FK -> cto_claims.id unique,
                  created_at)                                 -- TASK-045, append-only
cto_claims       (id, user_id FK, days, worked_on, reason, status[pending|approved|rejected|cancelled],
                  decided_by FK nullable, decided_at, decision_reason, cancelled_at, created_at)
                                                              -- TASK-047, guard_cto_claim
```

- `leave_requests.is_deleted` — **soft delete only**, per BR-04 (3-year retention). No hard-delete path exists anywhere in the codebase.
- `users.manager_id` is the sole source of truth for the scoped-visibility rule (US-04). A manager's queue query always filters `WHERE manager_id = :current_user_id`.

## API Design (selected)

| Method | Route                            | Auth          | Notes                                                          |
| ------ | -------------------------------- | ------------- | -------------------------------------------------------------- |
| POST   | /api/leave-requests              | Employee      | US-01. Validates date range server-side (AC2).                 |
| GET    | /api/leave-requests?scope=mine   | Employee      | US-02 balance context.                                         |
| GET    | /api/leave-requests?scope=team   | Manager       | US-04 — server-side filter on `manager_id`, never client-side. |
| POST   | /api/leave-requests/:id/decision | Manager, HR   | US-03. 403 if requester is not a direct report (AC3).          |
| GET    | /api/audit/:userId               | HR Admin      | US-05. Reads soft-deleted-excluded, never hard-deleted, rows.  |
| GET/POST | /api/jobs/accrual              | System (cron) | US-07. Vercel Cron sends GET; POST re-runs it by hand. Bearer `CRON_SECRET`. Idempotent — see ADR-LeaveTrack-E002. |
| GET/POST | /api/jobs/prune                | System (cron) | TASK-031. Deletes old sessions, sign-in attempts and rate-limit windows — never a record. Bearer `CRON_SECRET`; safe to re-run. |
| POST   | /api/client-errors               | Anyone        | TASK-032. A browser reports an error; scrubbed and forwarded to Sentry. Same-origin JSON ≤ 16 KB, strict fields. |
| POST   | /api/ops/test-error              | HR Admin      | TASK-023. Fails on purpose so HR can check error tracking end to end (ADR-LeaveTrack-E005). |

Error format: `{ success: false, error: { code, message } }` on every non-2xx response, per AGENTS.md convention.
A database that can't be reached (e.g. a paused Supabase project) is a `503 SERVICE_UNAVAILABLE` with `Retry-After`, never a 500; pages show "LeaveTrack is temporarily unavailable" within about 3 s, and each instance fails fast for 10 s after an outage is seen (`lib/db/availability.ts`, TASK-030).

## Security

- Every manager-scoped endpoint enforces the `manager_id` filter in the query itself, not in application logic that could be bypassed — this is the direct implementation of PRD NFR "enforced server-side, never client-side only."
- Session cookie (`lt_session`) is httpOnly, SameSite=Lax, Secure in production, 8h expiry; it holds an opaque token whose hash is looked up in `sessions` joined to `users` on every request (ADR-LeaveTrack-E003).

## Deployment Topology

- Single Next.js app on Vercel, single Supabase Postgres instance (pooled connection, not direct), both in Singapore (`sin1`) for staff in the Philippines; the app connects as `leavetrack_app`, a role that owns nothing (ADR-LeaveTrack-E004).
- The showcase deployment runs on free tiers (Supabase Free, Vercel Hobby) with sign-in codes sent through Gmail SMTP; a real launch would add a domain, an email provider and paid tiers (ADR-LeaveTrack-E004). Step by step: `docs/runbook-production.md`.
- Monthly accrual job (US-07) runs as a scheduled Vercel Cron hitting `/api/jobs/accrual` daily at 00:05 UTC (`vercel.json`); only the first successful run of each month accrues, catching up any month it missed (ADR-LeaveTrack-E002).
- Daily prune job (TASK-031, backlog #43) at 18:00 UTC hits `/api/jobs/prune`: sessions expired or revoked more than 30 days ago, and sign-in attempts and API rate-limit windows older than a day, are deleted in one transaction. Those three tables aren't decision records (BR-04 doesn't apply); they are the only tables the app role may delete from. A failed run is reported to Sentry; only accrual has a Sentry Cron monitor, the free plan's one (ADR-LeaveTrack-E005 amendment).
- Content-Security-Policy (TASK-029): built per request in `proxy.ts` with a fresh nonce, which Next.js stamps on its own scripts; `script-src` has no `'unsafe-inline'`, and every page renders per request so it can carry the nonce. API responses get `default-src 'none'`.
- API hardening (TASK-028): reviewed against the OWASP API Security Top 10 (2023) — `docs/security/owasp-api-top10.md`; the route inventory is `lib/api/routes.ts`.
- Notifications (PRD US-01 AC1, US-03): the approver is emailed on submit and the employee on a decision, over SMTP (Gmail in the showcase), after the commit and the response; a failure never affects the action (ADR-LeaveTrack-E006).
- Performance (BRD 800 concurrent staff; PRD p95 < 500 ms): load-tested in TASK-024 — p95 13 ms at 800 staff online on a local production build; lists are paged with a keyset cursor and an index matching the order. Report: `docs/perf/TASK-024-load-test.md`.
- Monitoring: unexpected server errors and the accrual job's daily check-ins go to Sentry (free plan) through a small server-side reporter — no SDK, nothing personal sent; a failed or missed run emails HR/ops (ADR-LeaveTrack-E005). Browser errors are sent to `/api/client-errors` and forwarded by the same reporter (TASK-032): no browser SDK, `connect-src 'self'`, and every page within its script budget (`docs/perf/TASK-032-page-weight.md`).

## Open Questions

- ~~Should `leave_policies` support mid-year policy changes?~~ **Answered (TASK-022):** HR changes a rate on the Policies page; it applies from the next monthly accrual, with no proration and no rewriting of balances already accrued. Every change is recorded in `policy_changes` (who, when, old, new) and never changed or deleted.
