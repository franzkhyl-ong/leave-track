-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — rate-limit the calendar file (TASK-044)
--
-- "Add to calendar" downloads one approved request as an .ics file. It is a small read, limited
-- per user like the other API actions (lib/data/rate-limits.ts API_LIMITS) so it can't be
-- scripted, so api_rate_limits must accept the 'calendar' action.
-- ═════════════════════════════════════════════════════════════════════════════

alter table public.api_rate_limits drop constraint api_rate_limits_action_check;
alter table public.api_rate_limits add constraint api_rate_limits_action_check
  check (action in ('submit', 'decide', 'cancel', 'export', 'calendar'));
