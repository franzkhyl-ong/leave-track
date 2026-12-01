# ADR-LeaveTrack-E004 — Production Environment (free-tier showcase)

**Status:** Accepted (2026-12-01, TASK-021)

## Context

LeaveTrack is deployed to showcase an AI-assisted development workflow in a presentation, not to
serve a paying organisation. It must run for real — real sign-in, real database, the daily accrual
job — on free tiers, without buying a domain. The hypothetical staff are in the Philippines.

Until now the app connected as the database owner (`postgres`): it could disable triggers, set
`session_replication_role = replica`, or truncate tables — every guard this project relies on
(no hard deletes, append-only audit, decision rules) could be switched off by a bug or an injection
in the app (backlog R5). Every table has row-level security enabled with no policies, so Supabase's
public REST API reads nothing; the owner bypasses RLS, a new role would not.

## Decision

1. **The app connects as `leavetrack_app`**, a login role that owns nothing, created by migration
   `20261201000000_app_role.sql`. Its password is set by hand in the Supabase SQL editor
   (runbook), never in git. Through the shared pooler its username is `leavetrack_app.<project-ref>`.
   - **Per-table grants**, explicit, checked by a test that compares the full matrix: select-only
     reference data; select/insert/update for the working tables; select/insert only for the
     append-only records (`audit_log`, `staff_imports`); delete only on `sessions` and
     `sign_in_attempts` (not decision records; pruning, #43). No TRUNCATE anywhere.
   - **New rows carry only what the app should set** (column-level INSERT grants): a leave request
     can only start as `pending` with no decision fields; audit and import rows always get the
     database's own timestamp.
   - Owning nothing, it can't `alter table … disable trigger`; `session_replication_role` is
     superuser-only (TASK-021 AC3).
   - **What this guarantees even if the app is compromised:** nothing retained can be deleted or
     truncated; `audit_log` and `staff_imports` can't be changed or backdated; a decided request
     stays decided (`guard_decision`); a new request starts pending. **What it doesn't:** the app
     legitimately writes `users` (the staff import), so roles and managers — which `guard_decision`
     trusts — are the app's to change. The comment on row-level security in the initial migration
     ("connects … as the database owner") is superseded by this ADR.
   - **BYPASSRLS**: RLS stays the wall for Supabase's REST API (anon and authenticated roles), and
     the app — which scopes every query in SQL (AGENTS.md rule 1) — isn't blocked by it. The
     alternative, a permissive policy per table for this role, adds a policy surface to review
     for no extra protection.
2. **Supabase Free + Vercel Hobby, in Singapore** (Supabase "Southeast Asia (Singapore)", Vercel
   functions `sin1` in `vercel.json`) — the closest region to the Philippines; each request makes
   two or three database round trips, so the two must sit together.
3. **Sign-in codes are sent through Gmail SMTP** (`smtp.gmail.com`, an app password), with the
   demo staff on plus-addresses of one Gmail inbox — no domain needed.
4. **Preview deployments get no database variables**: a PR preview can never read or write
   production data; it shows "The database isn't configured".
5. **Migrations reach production only through CI** (`db-push` after merge, preceded by a
   `--dry-run` in the log). The seed never runs there; the first two HR admins are created by the
   runbook's SQL.

## Consequences

- AC3 is enforced by Postgres, not by convention; e2e runs the whole app as `leavetrack_app`, so a
  missing grant fails CI before it reaches production.
- Every new table needs explicit grants in its migration (the matrix test fails otherwise).
- **Showcase limits, accepted:** Supabase Free pauses a project after about a week without activity
  (restore it before presenting); Gmail limits sending to roughly a few hundred emails a day;
  Vercel Hobby runs the cron once a day, within the hour, and is for non-commercial use.
- **A real launch would change:** a domain plus an email provider (SPF/DKIM), paid tiers (no
  pausing), Supabase Auth rate limits sized for the organisation (#42), and a staging project.
