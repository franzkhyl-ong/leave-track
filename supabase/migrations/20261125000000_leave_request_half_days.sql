-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — half days and the leave-day count (TASK-011, US-01)
--
-- Counting rule (product decision 2026-11-25): a request counts CALENDAR days,
-- weekends included (shift workers), inclusive of both ends. A request may start
-- at midday (start_half_day) and/or end at midday (end_half_day), 0.5 day each.
-- A single-day request may be a morning (end_half_day) or an afternoon
-- (start_half_day), never both — that would be zero days.
--
-- `days` is computed by Postgres so every consumer (balances, approvals, accrual)
-- reads one number. lib/utils/dates.ts countLeaveDays() mirrors this formula for
-- the form preview; tests/db asserts they agree.
-- ═════════════════════════════════════════════════════════════════════════════

alter table public.leave_requests
  add column start_half_day boolean not null default false,
  add column end_half_day   boolean not null default false;

alter table public.leave_requests
  add constraint leave_requests_single_day_half check (
    not (start_date = end_date and start_half_day and end_half_day)
  );

alter table public.leave_requests
  add column days numeric(5, 1) generated always as (
    (end_date - start_date + 1)
      - case when start_half_day then 0.5 else 0 end
      - case when end_half_day then 0.5 else 0 end
  ) stored;

comment on column public.leave_requests.start_half_day is
  'Leave starts at midday on start_date (afternoon only). US-01.';
comment on column public.leave_requests.end_half_day is
  'Leave ends at midday on end_date (morning only). US-01.';
comment on column public.leave_requests.days is
  'Calendar days requested, weekends included, minus 0.5 per half day. Generated.';
