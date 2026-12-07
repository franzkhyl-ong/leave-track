-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — no CTO leave requests yet (TASK-045 code review)
--
-- CTO can't be spent until "earn before use" exists (TASK-048). The app refuses it at submit, but
-- the app role can insert leave_requests, so a second insert path (a bug, a future import) could
-- create an approvable CTO request that silently uses credits. This makes the database refuse it
-- too. TASK-048 drops this guard in the same migration that adds its own checks.
-- ═════════════════════════════════════════════════════════════════════════════

create function public.guard_no_credited_requests() returns trigger
  language plpgsql
  set search_path = ''
as $$
begin
  if exists (
    select 1 from public.leave_types t where t.id = new.leave_type_id and t.credited
  ) then
    raise exception 'CTO can''t be requested yet (TASK-048)'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger leave_requests_no_credited
  before insert or update of leave_type_id on public.leave_requests
  for each row execute function public.guard_no_credited_requests();
