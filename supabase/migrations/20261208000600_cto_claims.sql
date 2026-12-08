-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — CTO claims (TASK-047, EPIC-5)
--
-- An employee claims CTO for a day they worked extra; the same reviewer as their leave decides it
-- (their manager, or HR if they have none). Approving creates exactly one credit, linked to the
-- claim, in the same transaction (lib/data/cto-claims.ts). Like leave requests: decisions are
-- final, nobody decides their own, only the claimant cancels (the API scopes it), never deleted.
-- ═════════════════════════════════════════════════════════════════════════════

create table public.cto_claims (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references public.users (id) on delete restrict,
  days             numeric(3, 1) not null
    check (days >= 0.5 and days <= 10 and days * 2 = trunc(days * 2)),
  worked_on        date not null,
  reason           text not null check (char_length(btrim(reason)) between 1 and 500),
  status           text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by       uuid references public.users (id) on delete restrict,
  decided_at       timestamptz,
  decision_reason  text check (decision_reason is null or char_length(btrim(decision_reason)) between 1 and 500),
  cancelled_at     timestamptz,
  created_at       timestamptz not null default now(),
  -- Each status has one shape, as for leave requests.
  constraint cto_claims_shape check (
    (status = 'pending' and decided_by is null and decided_at is null and decision_reason is null
      and cancelled_at is null)
    or (status = 'approved' and decided_by is not null and decided_at is not null
      and decision_reason is null and cancelled_at is null)
    or (status = 'rejected' and decided_by is not null and decided_at is not null
      and decision_reason is not null and cancelled_at is null)
    or (status = 'cancelled' and decided_by is null and decided_at is null
      and decision_reason is null and cancelled_at is not null)
  )
);

create index cto_claims_user_created_idx on public.cto_claims (user_id, created_at desc, id desc);
create index cto_claims_pending_idx on public.cto_claims (user_id) where status = 'pending';

-- Decisions are final; a decider must be the claimant's manager, or HR for people with no manager,
-- and never the claimant (the database backstop for lib/data/cto-claims.ts, as guard_decision).
create function public.guard_cto_claim() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if old.status <> 'pending' then
    raise exception 'CTO claim % is already %; decisions are final', old.id, old.status
      using errcode = 'restrict_violation';
  end if;
  if new.user_id <> old.user_id or new.days <> old.days or new.worked_on <> old.worked_on
     or new.reason <> old.reason then
    raise exception 'A CTO claim''s details never change' using errcode = 'restrict_violation';
  end if;
  if new.status in ('approved', 'rejected') then
    if new.decided_by = new.user_id then
      raise exception 'Nobody decides their own CTO claim' using errcode = 'restrict_violation';
    end if;
    if not exists (
      select 1 from public.users u
      where u.id = new.user_id
        and (
          u.manager_id = new.decided_by
          or (u.manager_id is null and exists (
            select 1 from public.users d where d.id = new.decided_by and d.role = 'hr_admin'))
        )
    ) then
      raise exception 'User % may not decide CTO claim %', new.decided_by, new.id
        using errcode = 'restrict_violation';
    end if;
  end if;
  return new;
end;
$$;

create trigger cto_claims_guard
  before update on public.cto_claims
  for each row execute function public.guard_cto_claim();

create trigger cto_claims_no_delete
  before delete on public.cto_claims
  for each row execute function public.forbid_hard_delete();

create trigger cto_claims_no_truncate
  before truncate on public.cto_claims
  for each statement execute function public.forbid_hard_delete();

alter table public.cto_claims enable row level security;

grant select on public.cto_claims to leavetrack_app;
grant insert (user_id, days, worked_on, reason) on public.cto_claims to leavetrack_app;
grant update (status, decided_by, decided_at, decision_reason, cancelled_at)
  on public.cto_claims to leavetrack_app;

-- A credit from a claim points back to it, and a claim becomes at most one credit.
alter table public.cto_credits
  add constraint cto_credits_claim_id_fkey foreign key (claim_id)
    references public.cto_claims (id) on delete restrict;
create unique index cto_credits_claim_idx on public.cto_credits (claim_id) where claim_id is not null;
grant insert (claim_id) on public.cto_credits to leavetrack_app;

-- One CTO credit per person per day worked, whether granted or claimed (TASK-047 code review), and
-- at most one live claim for a day — a second would mint a second credit for the same work.
create unique index cto_credits_user_day_idx on public.cto_credits (user_id, worked_on);
create unique index cto_claims_user_day_idx on public.cto_claims (user_id, worked_on)
  where status in ('pending', 'approved');
