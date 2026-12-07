-- ═════════════════════════════════════════════════════════════════════════════
-- LeaveTrack — the CTO leave type (TASK-045, EPIC-5)
--
-- Compensatory time off is earned as credits (cto_credits, next migration), not accrued
-- monthly. A leave type is now one of three kinds:
--   - accrued:   tracks_balance                 (Vacation, Sick — BR-06, leave_balances)
--   - credited:  credited                       (CTO — its balance comes from cto_credits)
--   - untracked: neither                        (Unpaid — never balance-checked, US-08)
-- CTO keeps tracks_balance = false, so every accrual path leaves it alone without a change:
-- guard_balance_type rejects a CTO leave_balances row, decisions never decrement it, the
-- accrual job and the policies editor skip it, and the staff import's defaults name only
-- Vacation and Sick.
-- ═════════════════════════════════════════════════════════════════════════════

alter table public.leave_types
  add column credited boolean not null default false,
  add constraint leave_types_one_kind check (not (credited and tracks_balance));

comment on column public.leave_types.credited is
  'Balance comes from cto_credits (earned), not leave_balances (accrued) — TASK-045.';

-- Fixed id, like the other reference rows (lib/mock/fixtures.ts LEAVE_TYPE_IDS.cto).
insert into public.leave_types (id, name, tracks_balance, credited) values
  ('10000000-0000-4000-8000-000000000004', 'CTO', false, true)
on conflict (id) do nothing;
