-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — leave-policy changes (TASK-022)
--
-- 1. policy_changes: every change to an employee's monthly accrual — who, when, the old and the
--    new rate (AC2). `source` says whether HR edited it or the staff import set a new person's
--    default. A permanent record: no update, delete or truncate; the app may insert only the
--    facts, never the time.
-- 2. leave_policies.accrual_per_month gets an upper bound of 5 days a month (60 a year): a
--    backstop for the editor's limit, so "125" typed for "1.25" can never reach the accrual job.
-- A rate applies from the next monthly accrual; nothing is prorated (ARCH open question).
-- ═════════════════════════════════════════════════════════════════════════════

create table public.policy_changes (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.users (id) on delete restrict,
  leave_type_id  uuid not null references public.leave_types (id) on delete restrict,
  old_rate       numeric(5, 2) check (old_rate between 0 and 5),
  new_rate       numeric(5, 2) not null check (new_rate between 0 and 5),
  changed_by     uuid not null references public.users (id) on delete restrict,
  changed_at     timestamptz not null default now(),
  source         text not null check (source in ('edit', 'import'))
);

create index policy_changes_changed_at_idx on public.policy_changes (changed_at desc);
create index policy_changes_user_id_idx on public.policy_changes (user_id);

create function public.forbid_record_update() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  raise exception '%.% is a permanent record; rows are never changed', tg_table_schema, tg_table_name
    using errcode = 'restrict_violation';
end;
$$;

create trigger policy_changes_no_update
  before update on public.policy_changes
  for each row execute function public.forbid_record_update();

create trigger policy_changes_no_delete
  before delete on public.policy_changes
  for each row execute function public.forbid_hard_delete();

create trigger policy_changes_no_truncate
  before truncate on public.policy_changes
  for each statement execute function public.forbid_hard_delete();

alter table public.policy_changes enable row level security;

alter table public.leave_policies
  add constraint leave_policies_rate_max check (accrual_per_month <= 5);

-- The app role (ADR-LeaveTrack-E004): read, and add the facts — the time is the database's own.
grant select on public.policy_changes to leavetrack_app;
grant insert (user_id, leave_type_id, old_rate, new_rate, changed_by, source)
  on public.policy_changes to leavetrack_app;

comment on table public.policy_changes is
  'Every change to a monthly accrual rate (TASK-022): who, when, old and new. Never changed or deleted.';
