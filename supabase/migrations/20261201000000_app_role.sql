-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — the app's own database role (TASK-021, ADR-LeaveTrack-E004, backlog R5)
--
-- The app connects as leavetrack_app instead of the table owner. It owns nothing, so it can't
-- disable triggers or alter tables; setting session_replication_role is superuser-only. Every
-- guard (no hard deletes, append-only records, decision rules) therefore holds even if the app
-- is compromised (AC3).
--
-- - NOLOGIN here: LOGIN and the password are set by hand in the Supabase SQL editor
--   (docs/runbook-production.md) — a password never goes in git. Roles are server-wide, so the
--   role is created only if it doesn't exist yet (race-safe); the grants below are per database.
-- - BYPASSRLS: every table keeps RLS on with no policies, so Supabase's REST API (anon,
--   authenticated) still reads nothing; the app scopes every query in SQL (AGENTS.md rule 1).
-- - Grants are explicit, per table. A new table needs its own grant in its migration;
--   tests/db/app-role.db.test.ts compares the full matrix and fails otherwise.
-- ═════════════════════════════════════════════════════════════════════════════

-- Race-safe "create if missing": databases on one server (parallel test files) may run this at once.
do $$
begin
  create role leavetrack_app nologin bypassrls;
exception
  when duplicate_object or unique_violation then null;
end;
$$;

grant usage on schema public to leavetrack_app;

-- Reference data: read only.
grant select on public.leave_types to leavetrack_app;

-- Working tables: read, add, change — never delete (BR-04; soft delete is an update).
grant select, insert, update on
  public.users,
  public.leave_policies,
  public.leave_balances,
  public.leave_requests,
  public.accrual_runs
to leavetrack_app;

-- Append-only records: read and add, never change or remove.
grant select, insert on public.audit_log, public.staff_imports to leavetrack_app;

-- Not decision records: old rows may be pruned (backlog #43).
grant select, insert, update, delete on public.sessions, public.sign_in_attempts to leavetrack_app;

comment on role leavetrack_app is
  'LeaveTrack app connection (ADR-LeaveTrack-E004): owns nothing, per-table grants, bypasses RLS (which stays the wall for the REST API).';
