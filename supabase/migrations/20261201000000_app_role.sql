-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — the app's own database role (TASK-021, ADR-LeaveTrack-E004, backlog R5)
--
-- The app connects as leavetrack_app instead of the table owner. It owns nothing, so it can't
-- disable triggers or alter tables; setting session_replication_role is superuser-only (AC3).
-- What that guarantees even if the app is compromised: nothing retained can be deleted or
-- truncated; audit_log and staff_imports can't be changed, nor their timestamps forged; a decided
-- request stays decided (guard_decision); and a new request can only start as pending (column
-- grants below). What it can't: the app legitimately writes users (the staff import), so roles
-- and managers — which guard_decision trusts — are the app's to change (ADR-LeaveTrack-E004).
--
-- - NOLOGIN here: LOGIN and the password are set by hand in the Supabase SQL editor
--   (docs/runbook-production.md) — a password never goes in git. Roles are server-wide, so the
--   role is created only if it doesn't exist yet; the grants below are per database.
-- - BYPASSRLS: every table keeps RLS on with no policies, so Supabase's REST API (anon,
--   authenticated) still reads nothing; the app scopes every query in SQL (AGENTS.md rule 1).
-- - Grants are explicit, per table. A new table needs its own grant in its migration;
--   tests/db/app-role.db.test.ts compares the full matrix and fails otherwise.
-- ═════════════════════════════════════════════════════════════════════════════

-- "Create if missing", safe if two databases on one server migrate at the same moment.
do $$
begin
  create role leavetrack_app nologin bypassrls;
exception
  when duplicate_object or unique_violation then null;
end;
$$;

-- A role made earlier (by hand, say) gets the attributes this migration relies on. LOGIN is left
-- as set: it's switched on by hand, and test runs share the role. (SUPERUSER and REPLICATION can
-- only be changed by a superuser; Supabase's postgres role never grants them.)
alter role leavetrack_app nocreaterole nocreatedb bypassrls;

grant usage on schema public to leavetrack_app;

-- Reference data: read only.
grant select on public.leave_types to leavetrack_app;

-- Working tables: read, add, change — never delete (BR-04; soft delete is an update).
grant select, insert, update on
  public.users,
  public.leave_policies,
  public.leave_balances,
  public.accrual_runs
to leavetrack_app;

-- Leave requests: a new one may set only what a submission sets, so status starts as 'pending'
-- and the decision fields empty — the app can't insert an already-decided request (decisions
-- are updates, which guard_decision checks).
grant select, update on public.leave_requests to leavetrack_app;
grant insert (user_id, leave_type_id, start_date, end_date, start_half_day, end_half_day, reason)
  on public.leave_requests to leavetrack_app;

-- Append-only records: read and add, never change or remove — and the time is always the
-- database's own (no occurred_at / imported_at from the app).
grant select on public.audit_log, public.staff_imports to leavetrack_app;
grant insert (leave_request_id, actor_id, action) on public.audit_log to leavetrack_app;
grant insert (imported_by, file_sha256, added, updated, reactivated, deactivated)
  on public.staff_imports to leavetrack_app;

-- Not decision records: old rows may be pruned (backlog #43).
grant select, insert, update, delete on public.sessions, public.sign_in_attempts to leavetrack_app;

comment on role leavetrack_app is
  'LeaveTrack app connection (ADR-LeaveTrack-E004): owns nothing, per-table grants, bypasses RLS (which stays the wall for the REST API).';
