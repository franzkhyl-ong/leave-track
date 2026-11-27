-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — decision guards (TASK-014, US-03)
--
-- 1. guard_decision(): a database backstop for the decision rules the API enforces
--    (lib/data/team.ts decideLeaveRequest). Code review item R4.
--    - Decisions are final: once a request is approved or rejected, its status,
--      decided_by, decided_at and decision_reason never change (no approved → rejected,
--      no return to pending). Soft delete (is_deleted) is still allowed.
--    - pending → decided: the decider is never the requester, and must be the
--      requester's manager — or an hr_admin when the requester has no manager
--      (AGENTS.md rule 1, the same scope as the approval queue).
--    The trigger only checks the decider when decided_by is set, so a half-filled
--    decision still fails leave_requests_decision_consistency with its own message.
--
-- 2. leave_balances.updated_at becomes nullable. It means "last accrual" (shown as the
--    balance's "as of" date, TASK-012); decisions never change it. A balance row created
--    by an approval (a tracked type with no row yet) has never been accrued → null.
-- ═════════════════════════════════════════════════════════════════════════════

create function public.guard_decision() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if old.status <> 'pending' then
    if new.status is distinct from old.status
       or new.decided_by is distinct from old.decided_by
       or new.decided_at is distinct from old.decided_at
       or new.decision_reason is distinct from old.decision_reason then
      raise exception 'Leave request % is already %; decisions are final', old.id, old.status
        using errcode = 'restrict_violation';
    end if;
    return new;
  end if;

  if new.status <> 'pending' and new.decided_by is not null then
    if new.decided_by = new.user_id then
      raise exception 'Nobody decides their own leave request'
        using errcode = 'restrict_violation';
    end if;

    if not exists (
      select 1
      from public.users u
      where u.id = new.user_id
        and (
          u.manager_id = new.decided_by
          or (
            u.manager_id is null
            and exists (
              select 1 from public.users d where d.id = new.decided_by and d.role = 'hr_admin'
            )
          )
        )
    ) then
      raise exception 'User % may not decide leave request %', new.decided_by, new.id
        using errcode = 'restrict_violation';
    end if;
  end if;

  return new;
end;
$$;

create trigger leave_requests_guard_decision
  before update on public.leave_requests
  for each row execute function public.guard_decision();

alter table public.leave_balances alter column updated_at drop not null;

comment on column public.leave_balances.updated_at is
  'Last accrual (the balance''s "as of" date). Null = never accrued. Decisions never change it.';
