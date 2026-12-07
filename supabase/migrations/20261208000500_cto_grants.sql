-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — granting CTO credits (TASK-046, EPIC-5)
--
-- A manager credits CTO to their direct reports, HR to people with no manager (the approval
-- queues' scope, checked in the insert itself — lib/data/cto.ts grantCtoCredit). The app role may
-- insert only the columns a grant sets; claim_id (TASK-047) and the generated expiry stay out.
-- Granting is rate-limited per user like the other API writes (TASK-027).
-- ═════════════════════════════════════════════════════════════════════════════

grant insert (user_id, days, worked_on, reason, granted_by) on public.cto_credits to leavetrack_app;

alter table public.api_rate_limits drop constraint api_rate_limits_action_check;
alter table public.api_rate_limits add constraint api_rate_limits_action_check
  check (action in ('submit', 'decide', 'cancel', 'export', 'calendar', 'cto_grant'));
