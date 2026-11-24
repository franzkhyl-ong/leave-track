-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — initial schema
-- Source of truth: docs/arch-docs/ARCH-LeaveTrack-v1.0.md § Data Model
--
-- Additions beyond the arch doc (approved in Day 0 PLAN, flagged for architect review):
--   [A1] leave_requests.decision_reason — US-03 AC2 requires a rejection reason.
--        users.created_at — account creation time, for audit context.
--   [A2] (moved) The accrual idempotency ledger (accrual_runs) is NOT part of this
--        migration. It ships with TASK-017's migration once ADR-LeaveTrack-E002 is accepted,
--        so this migration creates exactly the 6 tables in the arch doc (TASK-010 AC2).
--   [A3] Indexes on the scoped-visibility and audit access paths.
--   [A4] Triggers blocking hard DELETE on leave_requests / audit_log and UPDATE on
--        audit_log (BR-04: 3-year retention, append-only audit trail).
--   [A5] RLS enabled with NO policies on every table: Supabase's public REST API is
--        denied; only the server-side pooled connection reads/writes.
-- ═════════════════════════════════════════════════════════════════════════════

create extension if not exists pgcrypto;

-- ── Enums ────────────────────────────────────────────────────────────────────
create type public.user_role as enum ('employee', 'manager', 'hr_admin');
create type public.leave_status as enum ('pending', 'approved', 'rejected');
create type public.audit_action as enum ('submitted', 'approved', 'rejected');

-- ── users ────────────────────────────────────────────────────────────────────
create table public.users (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) > 0),
  email       text not null,
  role        public.user_role not null default 'employee',
  -- Sole source of truth for scoped visibility (US-04). Every manager query filters on it.
  manager_id  uuid references public.users (id) on delete restrict,
  created_at  timestamptz not null default now(),
  constraint users_email_lowercase check (email = lower(email)),
  constraint users_email_key unique (email),
  constraint users_not_own_manager check (manager_id is null or manager_id <> id)
);

-- ── leave_types ──────────────────────────────────────────────────────────────
create table public.leave_types (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  tracks_balance  boolean not null,
  constraint leave_types_name_key unique (name)
);

-- ── leave_policies ───────────────────────────────────────────────────────────
create table public.leave_policies (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.users (id) on delete restrict,
  leave_type_id      uuid not null references public.leave_types (id) on delete restrict,
  accrual_per_month  numeric(5, 2) not null check (accrual_per_month >= 0),
  constraint leave_policies_user_type_key unique (user_id, leave_type_id)
);

-- ── leave_balances ───────────────────────────────────────────────────────────
create table public.leave_balances (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.users (id) on delete restrict,
  leave_type_id  uuid not null references public.leave_types (id) on delete restrict,
  balance        numeric(6, 2) not null default 0,
  updated_at     timestamptz not null default now(),
  constraint leave_balances_user_type_key unique (user_id, leave_type_id)
);

-- ── leave_requests ───────────────────────────────────────────────────────────
create table public.leave_requests (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.users (id) on delete restrict,
  leave_type_id    uuid not null references public.leave_types (id) on delete restrict,
  start_date       date not null,
  end_date         date not null,
  reason           text not null check (length(trim(reason)) between 1 and 500),
  status           public.leave_status not null default 'pending',
  decided_by       uuid references public.users (id) on delete restrict,
  decided_at       timestamptz,
  decision_reason  text check (decision_reason is null or length(decision_reason) <= 500), -- [A1]
  -- Soft delete only (BR-04). No hard-delete path exists — see trigger below.
  is_deleted       boolean not null default false,
  created_at       timestamptz not null default now(),
  -- Backstop for US-01 AC2; the API validates first.
  constraint leave_requests_date_order check (end_date >= start_date),
  -- Decision fields are set together, and only once decided.
  constraint leave_requests_decision_consistency check (
    (status = 'pending' and decided_by is null and decided_at is null)
    or (status <> 'pending' and decided_by is not null and decided_at is not null)
  ),
  constraint leave_requests_rejection_reason check (
    status <> 'rejected' or (decision_reason is not null and length(trim(decision_reason)) > 0)
  )
);

-- ── audit_log ────────────────────────────────────────────────────────────────
create table public.audit_log (
  id                uuid primary key default gen_random_uuid(),
  leave_request_id  uuid not null references public.leave_requests (id) on delete restrict,
  actor_id          uuid not null references public.users (id) on delete restrict,
  action            public.audit_action not null,
  occurred_at       timestamptz not null default now()
);

-- ── Indexes [A3] ─────────────────────────────────────────────────────────────
create index users_manager_id_idx on public.users (manager_id);
create index leave_requests_user_id_idx on public.leave_requests (user_id);
create index leave_requests_active_user_status_idx
  on public.leave_requests (user_id, status)
  where not is_deleted;
create index leave_requests_decided_by_idx on public.leave_requests (decided_by);
create index leave_policies_leave_type_id_idx on public.leave_policies (leave_type_id);
create index leave_balances_leave_type_id_idx on public.leave_balances (leave_type_id);
create index audit_log_leave_request_id_idx on public.audit_log (leave_request_id);
create index audit_log_actor_occurred_idx on public.audit_log (actor_id, occurred_at);
create index audit_log_occurred_at_idx on public.audit_log (occurred_at);

-- ── Retention guards [A4] ────────────────────────────────────────────────────
create function public.forbid_hard_delete() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  raise exception 'Hard delete is not allowed on %.% (BR-04 retention). Use soft delete.',
    tg_table_schema, tg_table_name
    using errcode = 'restrict_violation';
end;
$$;

create function public.forbid_audit_update() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  raise exception 'audit_log is append-only (BR-04)'
    using errcode = 'restrict_violation';
end;
$$;

create trigger leave_requests_no_delete
  before delete on public.leave_requests
  for each row execute function public.forbid_hard_delete();

create trigger audit_log_no_delete
  before delete on public.audit_log
  for each row execute function public.forbid_hard_delete();

create trigger audit_log_no_update
  before update on public.audit_log
  for each row execute function public.forbid_audit_update();

-- TRUNCATE bypasses row triggers — block it at statement level too.
create trigger leave_requests_no_truncate
  before truncate on public.leave_requests
  for each statement execute function public.forbid_hard_delete();

create trigger audit_log_no_truncate
  before truncate on public.audit_log
  for each statement execute function public.forbid_hard_delete();

-- ── Row Level Security [A5] ──────────────────────────────────────────────────
-- Enabled with no policies: anon/authenticated roles via Supabase's REST API get
-- nothing. The app connects server-side as the database owner through the pooler.
alter table public.users          enable row level security;
alter table public.leave_types    enable row level security;
alter table public.leave_policies enable row level security;
alter table public.leave_balances enable row level security;
alter table public.leave_requests enable row level security;
alter table public.audit_log      enable row level security;

-- ── Documentation in the catalog ─────────────────────────────────────────────
comment on column public.users.manager_id is
  'Sole source of truth for scoped visibility (US-04). Manager queries filter on this in SQL.';
comment on column public.leave_requests.is_deleted is
  'Soft delete only (BR-04, 3-year retention). DELETE/TRUNCATE are rejected by trigger.';
comment on column public.leave_requests.decision_reason is
  'Manager''s reason; required when status = rejected (US-03 AC2).';
comment on table public.audit_log is
  'Append-only decision record (BR-04). UPDATE/DELETE/TRUNCATE are rejected by trigger.';
comment on table public.leave_types is
  'Reference data seeded by this migration: Vacation, Sick, Unpaid (BR-07).';

-- ── Reference data ───────────────────────────────────────────────────────────
-- leave_types is reference data the app cannot run without (BR-07), so it ships
-- with the migration (fixed IDs match supabase/seed.sql and lib/mock/fixtures.ts).
insert into public.leave_types (id, name, tracks_balance) values
  ('10000000-0000-4000-8000-000000000001', 'Vacation', true),
  ('10000000-0000-4000-8000-000000000002', 'Sick',     true),
  ('10000000-0000-4000-8000-000000000003', 'Unpaid',   false)
on conflict (id) do nothing;
