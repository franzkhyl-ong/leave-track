-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — the early accrual's rate limit (TASK-052, EPIC-4)
--
-- A showcase tool lets HR run next month's accrual early (DEMO_TOOLS=true). Like every API write,
-- it is rate-limited per user (TASK-027): the action check gains 'demo_accrual'.
-- ═════════════════════════════════════════════════════════════════════════════

alter table public.api_rate_limits drop constraint api_rate_limits_action_check;
alter table public.api_rate_limits add constraint api_rate_limits_action_check
  check (action in ('submit', 'decide', 'cancel', 'export', 'calendar', 'cto_grant', 'demo_accrual'));
