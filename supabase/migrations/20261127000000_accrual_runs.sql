-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — accrual ledger (TASK-017, US-07, ADR-LeaveTrack-E002)
--
-- accrual_runs: one row per month the accrual job has run. The job inserts the month
-- with ON CONFLICT DO NOTHING in the same transaction as the balance updates
-- (lib/data/accrual.ts): no row inserted ⇒ that month is already accrued ⇒ no-op (AC2).
-- Concurrent runs serialise on the primary key, so a month is never accrued twice.
--   period            first day of the month accrued (UTC)
--   ran_at            when the run's transaction started — the same now() as the balances'
--                     updated_at
--   balances_updated  balance rows the run changed, filled in by the same transaction
-- Rows are a record of completed runs: DELETE and TRUNCATE are rejected (BR-04 guards).
-- ═════════════════════════════════════════════════════════════════════════════

create table public.accrual_runs (
  period            date primary key,
  ran_at            timestamptz not null default now(),
  balances_updated  integer not null default 0 check (balances_updated >= 0),
  constraint accrual_runs_period_first_of_month check (extract(day from period) = 1)
);

create trigger accrual_runs_no_delete
  before delete on public.accrual_runs
  for each row execute function public.forbid_hard_delete();

create trigger accrual_runs_no_truncate
  before truncate on public.accrual_runs
  for each statement execute function public.forbid_hard_delete();

-- [A5] RLS with no policies, like every other table: nothing over Supabase's REST API.
alter table public.accrual_runs enable row level security;

comment on table public.accrual_runs is
  'Monthly accrual ledger (US-07, ADR-LeaveTrack-E002): one row per accrued month. Its primary key makes the job idempotent.';
