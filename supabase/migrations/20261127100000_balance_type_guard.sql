-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — balance type guard (TASK-018, US-08, AGENTS.md rule 6)
--
-- guard_balance_type(): a database backstop for "leave types are independent". A leave
-- type with tracks_balance = false (Unpaid) never has a balance, so nothing can ever
-- check one: the decision (lib/data/team.ts) and accrual (lib/data/accrual.ts) upserts
-- already skip untracked types; this rejects any write that doesn't.
--   - BEFORE INSERT also covers `insert … on conflict do update`: the insert is tried first.
--   - An unknown leave type is left to the foreign key.
-- Unpaid *policies* stay allowed (product decision, TASK-018): accrual ignores them and the
-- policies page shows "Not tracked".
-- ═════════════════════════════════════════════════════════════════════════════

-- Fail loudly rather than leave a row the guard would never let in.
do $$
begin
  if exists (
    select 1
    from public.leave_balances b
    join public.leave_types t on t.id = b.leave_type_id
    where not t.tracks_balance
  ) then
    raise exception 'leave_balances has rows for leave types that don''t track a balance (US-08); remove them before this migration';
  end if;
end;
$$;

create function public.guard_balance_type() returns trigger
  language plpgsql
  set search_path = ''
as $$
declare
  type_name text;
begin
  select t.name into type_name
  from public.leave_types t
  where t.id = new.leave_type_id and not t.tracks_balance;
  if found then
    raise exception '% doesn''t track a balance (US-08)', type_name
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger leave_balances_tracked_type_only
  before insert or update of leave_type_id on public.leave_balances
  for each row execute function public.guard_balance_type();
