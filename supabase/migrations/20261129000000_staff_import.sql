-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — staff import (TASK-020)
--
-- 1. users.deactivated_at: null = current staff. A leaver is marked, never deleted (BR-04):
--    their requests and audit history stay. "Current staff" reads (sign-in, accrual, the
--    policies page, team counts) skip them; history reads (the audit report) never do.
--    A later import that lists the person again clears it.
-- 2. staff_imports: who changed the staff list, when, from which file, and what changed.
--    Re-pointing managers changes who approves whose leave, so imports are kept like the
--    audit log: DELETE and TRUNCATE are rejected.
-- ═════════════════════════════════════════════════════════════════════════════

alter table public.users add column deactivated_at timestamptz;

comment on column public.users.deactivated_at is
  'Set when a staff import no longer lists the person (TASK-020). Null = current staff. Never deleted (BR-04).';

create index users_active_email_idx on public.users (email) where deactivated_at is null;

create table public.staff_imports (
  id            uuid primary key default gen_random_uuid(),
  imported_by   uuid not null references public.users (id) on delete restrict,
  imported_at   timestamptz not null default now(),
  file_sha256   text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  added         integer not null check (added >= 0),
  updated       integer not null check (updated >= 0),
  reactivated   integer not null check (reactivated >= 0),
  deactivated   integer not null check (deactivated >= 0)
);

create trigger staff_imports_no_delete
  before delete on public.staff_imports
  for each row execute function public.forbid_hard_delete();

create trigger staff_imports_no_truncate
  before truncate on public.staff_imports
  for each statement execute function public.forbid_hard_delete();

-- [A5] RLS with no policies, like every other table.
alter table public.staff_imports enable row level security;

comment on table public.staff_imports is
  'One row per applied staff import (TASK-020): who, when, which file, and the counts.';
