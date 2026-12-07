-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — rate-limit the audit export (TASK-037)
--
-- HR's CSV export reads every audit row that matches, so it is the heaviest request in the app.
-- It is limited per user like submitting, deciding and cancelling (TASK-027, lib/data/rate-limits.ts
-- API_LIMITS), so api_rate_limits must accept the 'export' action.
-- ═════════════════════════════════════════════════════════════════════════════

alter table public.api_rate_limits drop constraint api_rate_limits_action_check;
alter table public.api_rate_limits add constraint api_rate_limits_action_check
  check (action in ('submit', 'decide', 'cancel', 'export'));
