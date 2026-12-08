# ADR-LeaveTrack-E002 — Accrual Idempotency

**Status:** Accepted (2026-11-27, TASK-017) — with the amendments below. _(Drafted as Proposed during the Day 0 scaffold.)_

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

> **Superseded in part** — see _Amendments on acceptance_ below. The sample SQL here is the
> original proposal: the job upserts instead of `update … from` (amendment 1), and the period comes
> from the application clock in UTC instead of the database's `now()` (amendment 5).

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

## Amendments on acceptance (2026-11-27, TASK-017)

Accepted by the product owner with these changes; the implementation is `lib/data/accrual.ts`,
`app/api/jobs/accrual/route.ts` and `supabase/migrations/20261127000000_accrual_runs.sql`.

1. **Upsert, not UPDATE-only.** The sample `update … from leave_policies` above skips a user whose
   policy has no balance row yet (a new hire). The job inserts with
   `on conflict (user_id, leave_type_id) do update set balance = balance + excluded.balance`.
2. **The ledger records the run:** `accrual_runs(period date primary key, ran_at, balances_updated)`,
   with a first-of-month CHECK. DELETE and TRUNCATE are rejected like the other retained tables.
3. **GET and POST.** Vercel Cron only sends GET, with `Authorization: Bearer $CRON_SECRET`; POST is
   for a manual re-run. No `CRON_SECRET` → 503 and nothing runs; a wrong or missing token → 401.
4. **Daily schedule** (`5 0 * * *`, UTC). Idempotency makes days 2–31 no-ops, so a failed run on
   the 1st heals itself the next day.
5. **Current month only.** The period is the first day of the current month in UTC, worked out by
   the application (`accrualPeriod(at)`, so tests can pass any date) rather than `date_trunc('month',
   now())`. A month with no
   run is reported (`previousPeriodMissing`, a warn log) but not caught up — backlog #38.
6. **"As of".** `leave_balances.updated_at` is set to the run time; accrual is its only writer.
7. **A repeat run is a 200** with `accrued: false`, not a 409, so the scheduler never retries it.

## Amendment 6 — missed months are caught up (2026-12-02, TASK-023)

Supersedes "not caught up" in amendment 5 (backlog #38). When a run claims its month, it first
accrues every month between the latest one in the ledger and this one, oldest first, each with its
own `accrual_runs` row and one accrual, in the **same transaction** — so a failure leaves every one
of them unclaimed and the next run tries them all again. An empty ledger catches nothing up (the
first run ever starts the history). **At most 12 months:** more fails the run loudly without
catching anything up — years of months in one transaction could time out and roll back every day,
and a year's leave appearing at once is HR's decision (README: mark the months not to accrue as
done, then re-run). Today's rates apply to caught-up months (no proration, as
TASK-022 decided), and leavers don't accrue for them. A caught-up row is recognisable: its `ran_at`
falls in a later month. The result lists them (`caughtUp`, replacing `previousPeriodMissing`), and
the job reports them to Sentry as a warning (ADR-E005).

One failing row still fails the whole run (backlog #40, closed): with rates capped at 5 days a month
(TASK-022) a balance would take over 160 years to reach `numeric(6,2)`'s 9999.99, and a failure now
alerts at once.

## Amendment 7 — an early run for the showcase (2026-12-08, TASK-052)

With `DEMO_TOOLS=true` (off unless set), HR can preview and run **next month's** accrual from the
Monitoring card, to show live that a rate change reaches balances and that a month never accrues
twice. The run is `runMonthlyAccrual` for the first day of the month after today (UTC) — the same
claim in `accrual_runs`, the same transaction, catch-up first — so a second run is a no-op, and the
scheduled run on the 1st finds the month claimed and skips it. An early row is recognisable the
other way round from a caught-up one: its `ran_at` falls **before** its month. The preview reads the
same rules as `accrueOnce` (one shared definition: tracked types, current staff) and writes nothing.
No Sentry check-in: the monitor watches the daily schedule. HR only, 3 runs an hour, logged as
`accrual.early_run` with the user id. A real deployment leaves the flag unset: the routes answer HR with
404, and everyone else is refused first by `/api/ops`'s HR-only rule. The preview reads in one
read-only snapshot, says when a run would refuse (more than 12 missed months), and says when its
list is cut off.

