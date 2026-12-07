-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — cancelling a pending request (TASK-036, step 2 of 2)
--
-- 1. Who cancelled and when, in their own columns: "decided" keeps meaning approved or
--    rejected, so a cancellation never shows as someone's decision (the Decided tab, "Decided
--    this month", the audit report's decider).
-- 2. leave_requests_decision_consistency allows three shapes:
--      pending             — no decision, no cancellation
--      approved / rejected — decided_by + decided_at, no cancellation
--      cancelled           — cancelled_by + cancelled_at, no decision and no decision reason
--    Every existing row is pending, approved or rejected with no cancellation, so it still fits.
-- 3. guard_decision() (TASK-014) also guards cancelling — the database's backstop for the API
--    (lib/data/leave-requests.ts cancelLeaveRequest):
--    - Final means final: once not pending, status, decision and cancellation never change.
--    - pending → cancelled only by the requester (cancelled_by = user_id): not a manager, not
--      HR. The time is the database's own (cancelled_at := now()), never the app's.
--    - pending → approved / rejected: unchanged (the decider's scope, never your own).
-- 4. api_rate_limits accepts the 'cancel' action: cancelling is a write, limited per user like
--    submitting and deciding (TASK-027, lib/data/rate-limits.ts API_LIMITS).
-- Grants: none new. The app role's table-wide UPDATE covers the columns; its column-level
-- INSERT doesn't, so no request can start out cancelled.
-- ═════════════════════════════════════════════════════════════════════════════

alter table public.leave_requests
  add column cancelled_by uuid references public.users (id) on delete restrict,
  add column cancelled_at timestamptz;

alter table public.leave_requests drop constraint leave_requests_decision_consistency;
alter table public.leave_requests add constraint leave_requests_decision_consistency check (
  (status = 'pending'
    and decided_by is null and decided_at is null
    and cancelled_by is null and cancelled_at is null)
  or (status in ('approved', 'rejected')
    and decided_by is not null and decided_at is not null
    and cancelled_by is null and cancelled_at is null)
  or (status = 'cancelled'
    and decided_by is null and decided_at is null and decision_reason is null
    and cancelled_by is not null and cancelled_at is not null)
);

create or replace function public.guard_decision() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if old.status <> 'pending' then
    if new.status is distinct from old.status
       or new.decided_by is distinct from old.decided_by
       or new.decided_at is distinct from old.decided_at
       or new.decision_reason is distinct from old.decision_reason
       or new.cancelled_by is distinct from old.cancelled_by
       or new.cancelled_at is distinct from old.cancelled_at then
      raise exception 'Leave request % is already %; decisions are final', old.id, old.status
        using errcode = 'restrict_violation';
    end if;
    return new;
  end if;

  if new.status = 'cancelled' then
    if new.cancelled_by is distinct from new.user_id then
      raise exception 'Only the person who asked for leave request % may cancel it', new.id
        using errcode = 'restrict_violation';
    end if;
    new.cancelled_at := now();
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

alter table public.api_rate_limits drop constraint api_rate_limits_action_check;
alter table public.api_rate_limits add constraint api_rate_limits_action_check
  check (action in ('submit', 'decide', 'cancel'));

