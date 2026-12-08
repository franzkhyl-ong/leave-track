-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — CTO credits (TASK-045, EPIC-5)
--
-- Each row is CTO someone earned by working extra (hours stay in the company timesheet: the
-- BRD rules out attendance). Owner's rules (2026-12-07): at least half a day, in half-day
-- steps; a credit can be used for leave up to and including 3 months after the day worked.
-- A record, so append-only (rule 2): never updated or deleted — an expired credit simply stops
-- counting. Granting (TASK-046) and claims (TASK-047) come later; this task only reads.
-- ═════════════════════════════════════════════════════════════════════════════

create table public.cto_credits (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.users (id) on delete restrict,
  days        numeric(3, 1) not null
    check (days >= 0.5 and days <= 10 and days * 2 = trunc(days * 2)),
  worked_on   date not null,
  -- The last day the credit can be used: 30 Nov → 28 Feb (Postgres keeps month ends).
  expires_on  date generated always as ((worked_on + interval '3 months')::date) stored,
  reason      text not null check (char_length(btrim(reason)) between 1 and 500),
  granted_by  uuid not null references public.users (id) on delete restrict,
  -- The claim it came from (TASK-047); null when a manager or HR granted it directly.
  claim_id    uuid,
  created_at  timestamptz not null default now()
);

-- A person's credits, soonest to expire first (the balance and its list read in this order).
create index cto_credits_user_expiry_idx on public.cto_credits (user_id, expires_on, id);

create trigger cto_credits_no_update
  before update on public.cto_credits
  for each row execute function public.forbid_record_update();

create trigger cto_credits_no_delete
  before delete on public.cto_credits
  for each row execute function public.forbid_hard_delete();

create trigger cto_credits_no_truncate
  before truncate on public.cto_credits
  for each statement execute function public.forbid_hard_delete();

alter table public.cto_credits enable row level security;

-- Read only for now; TASK-046 grants INSERT when there is a way to grant credits.
grant select on public.cto_credits to leavetrack_app;
