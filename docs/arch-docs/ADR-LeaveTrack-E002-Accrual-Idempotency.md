# ADR-LeaveTrack-E002 — Accrual Idempotency

**Status:** Proposed _(drafted during Day 0 scaffold; referenced by ARCH-LeaveTrack-v1.0 § API Design but not yet written — needs architect sign-off)_

## Context

US-07 requires a monthly job (`POST /api/jobs/accrual`, Vercel Cron) that adds each user's
`accrual_per_month` to their balance. AC2: running it twice in the same month must not
double-accrue. Vercel Cron can deliver a request more than once, and an operator may re-trigger
the job manually after a partial failure. The ARCH data model has no field that records which
months have been accrued.

## Options Considered

1. **`accrual_runs(period date primary key)` ledger table** — the job inserts the current period
   with `ON CONFLICT DO NOTHING` in the same transaction as all balance updates; zero rows
   inserted ⇒ already accrued ⇒ no-op.
   - Pros: one row per month, trivially auditable; atomic with the updates; concurrent duplicate
     runs serialize on the primary key.
   - Cons: all-or-nothing per month — a new hire added mid-month after the run is not picked up
     until next month (acceptable: matches "as of the last completed monthly accrual", US-02 AC1).
2. **`leave_balances.last_accrued_period` per row** — update only rows where the column < period.
   - Pros: per-row granularity; partial runs resumable.
   - Cons: adds a column to a table the arch doc defines; harder to answer "did November run?".
3. **Application-level lock / check of `updated_at`** — rejected: `updated_at` also changes on
   approvals, and app-level checks race under concurrent invocations.

## Decision (proposed)

Option 1: an `accrual_runs` table (`period date primary key`, constrained to the first day of a
month). **Not yet in the schema:** TASK-010 keeps the initial migration to the 6 arch-doc tables, so
`accrual_runs` ships in TASK-017's own migration once this ADR is accepted. The job runs in a single
transaction:

```sql
insert into accrual_runs (period) values (date_trunc('month', now())::date)
on conflict (period) do nothing
returning period;               -- no row returned → already accrued → exit
-- then, same transaction:
update leave_balances b
   set balance = b.balance + p.accrual_per_month, updated_at = now()
  from leave_policies p
  join leave_types t on t.id = p.leave_type_id and t.tracks_balance
 where b.user_id = p.user_id and b.leave_type_id = p.leave_type_id;
```

At ~800 users × 2 tracked types the whole run is a single small transaction.

## Consequences

- Positive: AC2 is guaranteed by a primary key, not by application timing; the ledger doubles as
  an operational record of completed runs.
- Negative: mid-month policy assignments wait for the next run (see ARCH Open Questions on
  mid-year policy changes — Sprint 2).
