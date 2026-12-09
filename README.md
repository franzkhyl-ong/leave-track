# LeaveTrack

Self-service leave management: employees request leave and check balances, managers approve
their direct reports' requests, and HR gets an auditable decision record.

- **Live site:** <https://leave-track-plum.vercel.app> · health: <https://leave-track-plum.vercel.app/api/health>
- **Source:** <https://github.com/franzkhyl-ong/leave-track>

> **Status: a showcase, live on free tiers.** EPIC-1 to EPIC-5 are done (US-01 to US-08, plus the
> proposed US-09 to US-11 in [`docs/traceability.md`](docs/traceability.md)). It runs for real —
> emailed sign-in codes, Postgres, a daily accrual job, email notifications, error monitoring — but
> on free plans with no domain, so it isn't production-ready for a real company (backlog #50).
> Reviewing the live app? Start at [Checking the live app](#checking-the-live-app).

## Checking the live app

For a reviewer looking at <https://leave-track-plum.vercel.app>.

**Is it up, and which version?** Open `/api/health`: `"database": "ok"` and `version`, the commit
it runs (compare it with `main` on GitHub). If the site says "LeaveTrack is temporarily unavailable",
the free Supabase project has paused after a week without use; the owner restores it.

**Signing in.** Sign-in is an emailed 6-digit code, and the demo staff are plus-addresses of the
owner's Gmail inbox (`docs/demo/demo-staff.csv`): HR (Isabel, Marco), managers (Andrea, Paolo) and
their teams. A reviewer can't receive those codes, so either the owner signs in for you (screen
share), or the owner adds you as a person on the Staff page (your email and role in the staff CSV).
The second is permanent: people are never deleted, only marked as leavers.

**Logs.** The app logs structured JSON with pino (`lib/logger.ts`): one line per business event —
`leave_request.decided`, `leave_request.cancelled`, `calendar.export_downloaded`,
`accrual.early_run`, rate limits, sign-in limits — with **user ids, never names, emails, codes,
tokens or IP addresses** (AGENTS.md). In production they are Vercel's runtime logs: Vercel →
the project → **Logs** (filter by path or message). The scheduled jobs log there too ("Accrual
completed" or "Accrual skipped: month already accrued"; the prune job's counts).

**Errors and the accrual monitor.** Unexpected server and browser errors go to Sentry, scrubbed of
emails and tokens, and the daily accrual job checks in to a Sentry cron monitor — see
[Monitoring](#monitoring). To see it work: as HR, **Home → Monitoring → Send a test error**; an issue
appears in Sentry within a minute.

**Access.** The Vercel project and the Sentry organisation belong to the owner's accounts; ask the
owner for access, or for a screen share of **Vercel → Logs** and **Sentry → Issues / Crons**.

**Where to look in the repo.** [`AGENTS.md`](AGENTS.md) (the rules), [`knowledge/HANDOFF.md`](knowledge/HANDOFF.md)
(the brief), [`docs/traceability.md`](docs/traceability.md) (requirement → task → tests),
`docs/arch-docs/` (architecture and decisions), [`docs/runbook-production.md`](docs/runbook-production.md)
(how production was set up), `knowledge/retros/` (what happened in every task).

## Quick start

Requires **Node 24** (`.nvmrc`) and **Docker** (for the local Supabase stack: database, sign-in
codes and an inbox to read them).

```bash
npm install
npm run db:start   # local Supabase; prints the API URL, anon key and database URLs
npm run db:reset   # migrations + supabase/seed.sql
```

Create `.env.local` with what `db:start` printed:

```bash
DATABASE_URL=<the pooler URL db:start prints, port 54329>
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_ANON_KEY=<anon key>
```

Then `npm run dev`, open <http://localhost:3000>, enter one of the seeded emails below and press
**Email me a code**. The code arrives in the local inbox, Mailpit: <http://localhost:54324>.

| Email                       | Role     | You'll see                                     |
| --------------------------- | -------- | ---------------------------------------------- |
| `maya.santos@example.com`   | Employee | Dashboard, balance, request form, own requests |
| `daniel.okafor@example.com` | Manager  | + Approvals queue for his 5 direct reports     |
| `priya.raman@example.com`   | HR Admin | + Audit report and leave policies              |

Any other address gets the same "If that email is registered…" message and no code.

## Scripts

| Command                                   | What it does                                            |
| ----------------------------------------- | ------------------------------------------------------- |
| `npm run dev`                             | Start the dev server                                    |
| `npm run build` / `npm start`             | Production build / serve it                             |
| `npm run lint` / `npm run lint:fix`       | ESLint                                                  |
| `npm run format` / `npm run format:check` | Prettier                                                |
| `npm run typecheck`                       | TypeScript, no emit                                     |
| `npm test` / `npm run test:watch`         | Vitest                                                  |
| `npm run db:start`                        | Start local Supabase (Docker required)                  |
| `npm run db:reset`                        | Recreate the local DB: migrations + `supabase/seed.sql` |
| `npm run db:push`                         | Push migrations to the linked Supabase project          |

## Configuration

Copy `.env.example` to `.env.local`. Every variable is documented in that file and validated at
runtime by `lib/env.ts`; the app builds without any of them, but signing in needs the database and
Supabase Auth.

- `APP_ENV` — `development | staging | production`. When unset it is inferred and fails closed:
  `VERCEL_ENV` on Vercel, otherwise **any production build (`next start`, Docker) counts as
  production**.
- `SUPABASE_URL` / `SUPABASE_ANON_KEY` — Supabase Auth, which sends and checks sign-in codes
  (server-side only). Unset → the sign-in page says sign-in isn't configured.
- `DATABASE_URL` — Supabase **pooler** URL (port 6543). When set, `/api/health` pings the DB.
- `DIRECT_URL` — direct connection for migrations only.

## Local database (optional)

**Your own leave is real data:** the balance, My requests, Request leave and the dashboard's
"My balance" / "Recent requests" read Postgres, and submitting writes to it (TASK-011/012).
Without `DATABASE_URL` those pages show a "The database isn't configured" error state instead.
Approvals, the nav badge and the manager dashboard read Postgres too (TASK-013), and approving or
rejecting writes the decision, the balance change and the audit row (TASK-014). The HR audit
report, leave policies and HR dashboard panel read it as well (TASK-015) — no page reads mock data.

The Quick start sets it up with the Supabase CLI; check <http://localhost:3000/api/health>.

For the database alone (no sign-in), plain Docker works too (reuses the test container):

```bash
npm run db:test:up
docker exec leave-track-test-db psql -U postgres -c "create database leavetrack_dev"
for f in supabase/migrations/*.sql supabase/seed.sql; do
  docker exec -i leave-track-test-db psql -U postgres -d leavetrack_dev -v ON_ERROR_STOP=1 < "$f"
done
# .env.local
DATABASE_URL=postgres://postgres:postgres@localhost:55432/leavetrack_dev
```

## Database tests

`npm run test:db` creates a fresh database, applies every migration in `supabase/migrations/`,
checks the schema (tables, columns, foreign keys, indexes, RLS, no-hard-delete triggers) and the
seed, then drops it. It needs any Postgres 17 server — the scripts below start a throwaway one in
Docker:

```bash
npm run db:test:up
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:55432/postgres npm run test:db
npm run db:test:down
```

## End-to-end tests

`npm run test:e2e` (Playwright, Chromium) runs, in order:

1. **Every page** (`tests/e2e/pages.spec.ts`, TASK-033) as each role sees it, at a tablet (768px)
   and a desktop (1280px) width, in light and dark: an axe accessibility scan, no horizontal
   scroll, no CSP violation, and 40px touch targets at tablet width. Read-only, so 4 at a time.
2. **Phones** (`mobile.spec.ts` and the rest, TASK-016 onwards) on a 375px iPhone profile, then a
   320px phone: the submit form, balance, bottom nav, sign-in, decisions, imports, CSP, outages,
   browser errors (US-06). These change data, so one at a time.

It builds the app, starts it on port 3100 (and a second server whose database is down on 3101),
rebuilds a `leavetrack_e2e` database from the seed on the same server as the database tests, and
signs in by creating real sessions for the seeded employee, manager and HR admin. A new page goes
in `VIEWS` in `pages.spec.ts`.

The projects run in a chain — `pages`, then `mobile-375`, then `mobile-320` — so a failure in one
skips the rest (they show as "did not run"): fix the first failure, then run again. To run one
project on its own, add `--no-deps`, e.g. `npm run test:e2e -- --project=mobile-320 --no-deps`.

```bash
npx playwright install chromium   # once
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:55432/postgres npm run test:e2e
```

Locally it reuses a server already running on port 3100 — stop it first if you changed code.

CI runs the same suite against a Postgres service container before migrations can be pushed. Its
`next build` is the only build in CI (TASK-033): a build error fails the e2e job.

`supabase/seed.sql` is generated from `lib/mock/fixtures.ts`. After changing fixtures, run
`npm run db:seed:generate`; `npm test` fails if the two drift apart.

## Project layout

```
app/(auth)/login     Sign-in: email → 6-digit code (Supabase Auth) → session cookie
app/(app)/…          Authenticated pages inside the app shell
app/api/health       Liveness/readiness probe
components/ui        Design-system primitives (Tideline)
components/layout    App shell: sidebar, top bar, bottom nav, drawer
components/leave     Domain components (balance card, request form, approval card, …)
lib/auth             Route rules (proxy + pages), session helpers, Supabase Auth client
lib/api              Error codes, response envelope, route wrapper
lib/db               Pooled Postgres client (lazy)
lib/mock             Fixtures (generate supabase/seed.sql; the unit tests' seeded users)
proxy.ts             Route guard (Next.js 16 proxy)
supabase/            Migrations, seed, CLI config
knowledge/           Standards, design system, prompt templates, patterns
```

## Deploying

LeaveTrack runs on **Supabase** (database, sign-in codes) and **Vercel** (the app), both on free
tiers in Singapore (ADR-LeaveTrack-E004). Follow [`docs/runbook-production.md`](docs/runbook-production.md)
step by step — it's written for a first-time Supabase user. In short:

- Migrations reach production only through CI: after a merge to `main`, the **Apply migrations
  (Supabase)** job shows a dry run, then applies them. The seed never runs there.
- The app connects as `leavetrack_app` (owns nothing, per-table grants), not the database owner.
- Preview deployments get no database variables, so they can't touch real data.
- For a presentation, import `docs/demo/demo-staff.csv` (12 people on plus-addresses of one Gmail
  inbox) on the Staff page.

## Contributing

Read [`AGENTS.md`](./AGENTS.md) first. Commits follow Conventional Commits; the pre-commit hook
lints and formats staged files. CI runs lint, format check, typecheck, tests, build and
`npm audit`, then applies migrations on `main` once Supabase secrets are configured.

## Leave policies

HR sets each person's monthly accrual on **Leave policies**: **Edit** on a row for one person, or
tick several people and set one leave type's rate for all of them. Rates are 0–5 days a month in
steps of 0.01 (0 = no accrual); Unpaid has no rate. A change applies from the **next** accrual on
the 1st — balances already accrued don't change. Every change, including the defaults the staff
import gives new people, is listed under **Recent changes** and kept for good. If another HR admin
changed the same rate meanwhile, the save is refused with "reload" rather than overwriting it.

## Importing staff

HR keeps the staff list in LeaveTrack by uploading it as CSV on **Staff** (HR admins only). The
file is the **whole** staff list — `name,email,role,manager_email` (download the template on the
page). Roles are `employee`, `manager` or `hr_admin`; leave `manager_email` empty for people HR
reviews.

- **Preview first:** the page shows who would be added, updated, brought back or marked as leaving,
  and every problem in the file by row. Nothing changes until you press **Import staff list**.
- **The whole file or nothing:** any bad row (unknown manager, duplicate email, a manager loop, an
  unknown role, a manager who is an employee) rejects the file.
- **Leavers:** anyone missing from the file is marked as a leaver. Their sign-in stops at once; their
  requests and history stay. Listing them again brings them back.
- **Safeguards:** the file must keep at least 2 HR admins and the person importing it, and is refused
  if it would mark more than 10% of staff (and at least 5 people) as leavers.
- New people start on Vacation 1.25 and Sick 0.83 days a month.

**A brand-new database has nobody who can sign in**, so nobody can import. Create the first two HR
admins once, in the database's SQL editor, then import the full list as one of them:

```sql
insert into users (name, email, role) values
  ('First Admin', 'first.admin@yourcompany.com', 'hr_admin'),
  ('Second Admin', 'second.admin@yourcompany.com', 'hr_admin');
insert into leave_policies (user_id, leave_type_id, accrual_per_month)
select u.id, t.id, case t.name when 'Vacation' then 1.25 else 0.83 end
from users u join leave_types t on t.tracks_balance
where u.role = 'hr_admin'
on conflict (user_id, leave_type_id) do nothing;
```

## Accrual job

Monthly leave accrual (US-07) is `GET`/`POST /api/jobs/accrual`. Vercel Cron calls it daily at
00:05 UTC (`vercel.json`). Only the first successful run of each month adds anything; later runs
return `accrued: false`. The `accrual_runs` ledger is the record (ADR-LeaveTrack-E002).

- **Vercel:** set `CRON_SECRET` (16+ characters) in the project's environment variables. Vercel Cron
  sends it as `Authorization: Bearer …` on its own.
- **Locally:** put `CRON_SECRET` in `.env.local`, then:

  ```bash
  curl -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/jobs/accrual
  ```

  The seed already counts November 2026 as accrued, so a run in that month is a no-op.

Without `CRON_SECRET` the job returns 503 and does nothing; a missing or wrong token gets 401.

A month the job missed (say the project was paused) is **caught up** by the next successful run:
it accrues each missed month first, oldest first, each with its own ledger row, all in one
transaction (ADR-LeaveTrack-E002 amendment 6). The response lists them in `caughtUp`.

### Accrual: check and re-run

**Is it healthy?** Any of these:

- **Sentry → Crons → `accrual-job`:** a green check-in every day. A red one, or a missed one, has
  already emailed you.
- **HR's Home page → Monitoring → Last accrual:** the latest month accrued and when it ran.
- **Vercel → Logs**, search `accrual`: "Accrual completed", "Accrual skipped: month already
  accrued", or "caught up missed months".
- **Supabase → SQL Editor:**

  ```sql
  select period, ran_at, balances_updated from accrual_runs order by period desc limit 6;
  ```

  One row per month. A row whose `ran_at` is in a later month was caught up.

**Re-run it** (safe at any time — a month already accrued is never added twice). Take the
`CRON_SECRET` from your password manager (Vercel won't show it again); don't paste it anywhere else:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://<your-app>.vercel.app/api/jobs/accrual
```

| Response                                             | Meaning                                                                 |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| `"accrued": true, "caughtUp": []`                    | This month accrued now.                                                 |
| `"accrued": true, "caughtUp": ["2026-11-01", …]`     | Missed months were added first, then this month.                        |
| `"accrued": false`                                   | Already done this month — nothing changed.                              |
| 500 `INTERNAL`                                       | The run failed and changed nothing. Read the Sentry issue, fix, re-run. |
| 500, the log says \"… months missed … more than 12\" | Over a year missed: nothing is caught up on its own. See below.         |
| 503 "Accrual job is not configured"                  | `CRON_SECRET` is missing in Vercel Production; add it and redeploy.     |
| 503 "Database unreachable" / timeout                 | The Supabase project is paused or down: restore it, then re-run.        |
| 401                                                  | Wrong or missing secret.                                                |

**After a paused project:** restore it in Supabase, then re-run (or wait for the next day's run) —
the missed months are caught up (up to 12; ADR-LeaveTrack-E002 amendment 6). **After a failure:**
the run changed nothing, so fix the cause the Sentry issue shows, then re-run; it accrues
everything that's due.

**More than 12 months missed:** the run refuses, so that a whole year isn't added by surprise. HR
decides which months staff should get. Mark each month they should **not** get as done, in the
Supabase SQL Editor (one row per month, first of the month), then re-run — the rest (at most 12)
are caught up:

```sql
insert into accrual_runs (period, balances_updated) values ('2027-11-01', 0), ('2027-12-01', 0);
```

A row with `balances_updated = 0` and a `ran_at` long after its month is how such a decision shows
in the ledger.

## Prune job

`GET`/`POST /api/jobs/prune` (TASK-031) deletes rows nothing reads any more, so three tables don't
grow forever: sessions that expired or were revoked more than 30 days ago, sign-in attempts older
than a day, and API rate-limit windows older than a day. It never touches a record — requests,
decisions, audit, balances, policies, imports — and the app's database role can't delete those
anyway (ADR-LeaveTrack-E004). Vercel Cron calls it daily at 18:00 UTC (02:00 in Manila), with the
same `CRON_SECRET` as the accrual job; without it the job returns 503 and deletes nothing.

### Prune: check and re-run

**Is it healthy?** Vercel → **Logs**, search `prune`: "Prune job: old rows deleted", with the counts,
once a day. A failed run is a Sentry issue (and an email). It has no Sentry Cron monitor — the free
plan has one, and accrual keeps it — so a day it didn't run at all isn't alerted. That is harmless:
the next run deletes everything that's due.

**Re-run it** — safe at any time; a second run finds nothing to delete:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://<your-app>.vercel.app/api/jobs/prune
```

| Response                                                      | Meaning                                                                              |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `{ "sessions": 3, "signInAttempts": 40, "apiRateLimits": 5 }` | Deleted that many rows. Zeros are normal on a quiet day.                             |
| 500 `INTERNAL`                                                | The run failed and deleted nothing (one transaction). Read the Sentry issue, re-run. |
| 503 "Prune job is not configured"                             | `CRON_SECRET` is missing in Vercel Production; add it and redeploy.                  |
| 503 "LeaveTrack is temporarily unavailable…"                  | The Supabase project is paused or down: restore it. Nothing is lost by a missed day. |
| 401                                                           | Wrong or missing secret.                                                             |

## Security

Reviewed against the OWASP API Security Top 10 (2023) in
[`docs/security/owasp-api-top10.md`](docs/security/owasp-api-top10.md) — each risk, how it's
handled, and the tests that prove it. In short: access is scoped in SQL; request bodies accept only
their own fields, are size-capped (413) and every input has a length limit; writes must come from
the app's own pages (403 otherwise); unsupported methods get 405; security headers on every
response, with a Content-Security-Policy that carries a fresh nonce per request, so only the app's
own scripts run (TASK-029); no `.unsafe()` or string-built SQL (a lint rule catches the direct forms), and an injection
test suite runs against real Postgres.

## Sign-in and API limits

To stop anyone using up a colleague's sign-in attempts or flooding the API (TASK-027,
ADR-LeaveTrack-E003 amendment):

- **Sign-in, per 15 minutes:** 3 code requests and 5 wrong codes per address _from one network_;
  20 and 30 per network across all addresses; 30 and 100 per address across all networks. A
  stranger on one network can't lock you out (it would take about 10 networks working together).
  Networks are stored only as keyed hashes (`CLIENT_KEY_SECRET`), never as IP addresses.
- **API writes, per person:** 20 leave requests an hour and 120 decisions per 10 minutes. Over that
  the API answers `429 RATE_LIMITED` with `Retry-After`, and the form shows "try again in N minutes".
  Every request counts, including ones that are refused (bad input, a conflict) — so a script
  retrying a broken request is stopped too.
- Every limit hit is a Sentry warning (no addresses).

## Monitoring

Unexpected server errors and the accrual job go to **Sentry** (free plan, ADR-LeaveTrack-E005),
when `SENTRY_DSN` is set — in Vercel Production only. Nothing is reported locally, in CI or from
previews. Events never contain request headers, cookies or user details, and emails and tokens in
messages are scrubbed. Setup: `docs/runbook-production.md` step 10.

**Check it end to end:** sign in as HR → **Home → Monitoring → Send a test error**. Within a minute
the error appears in Sentry, with the made-up email and token in it shown as `[email]` and
`[token]`. Sentry emails you the first time an issue appears; to get the email again, mark the
issue **Resolved** in Sentry first.

To keep an outage from using up the free quota (5k a month) or slowing anyone down, reports are
sent after the response, the same error at most once per 30 seconds, and at most 30 a minute. The
accrual monitor's settings (schedule, margin, alert on the first failure) come from the code
(`checkInPayload`) and are sent with every run, so a change made in Sentry's screens is
overwritten — change the code instead.

## Notifications

When someone submits a request, its approver gets an email — their manager, or every HR admin
(except themselves) for people with no manager. When it's decided, the employee gets an email with
the decision and any reason. CTO works the same way: a claim emails its reviewer, its decision
emails the claimant (with the use-by day), and CTO credited directly emails the person credited.
All link back to LeaveTrack; decisions are only made in the app.
Emails go out after the response, so a mail problem never affects the request (it is logged and
reported to Sentry). Sending is on only when `SMTP_USER` and `SMTP_PASSWORD` are set — in Vercel
Production. Setup: `docs/runbook-production.md` step 11. Locally, point it at Supabase's Mailpit
(see `.env.example`). ADR-LeaveTrack-E006.

## Performance

Checked against the BRD/PRD targets (800 concurrent staff; p95 under 500 ms for the balance and
request-list endpoint) with 800 synthetic staff and three years of history: **p95 13 ms, 0 errors**
on a local production build; with the live site's network time from the Philippines (p95 113 ms),
about 130–150 ms in production. Setup, results and limits: [`docs/perf/TASK-024-load-test.md`](docs/perf/TASK-024-load-test.md).
Re-run with `npm run test:load` (local only, about 10 minutes, needs Docker and the test Postgres).

My requests shows 20 at a time and the audit report 100, with "Older →" / "← Newest" links; the
API takes `cursor` (the previous response's `nextCursor`) and `limit`.

## Health check

`GET /api/health` → `{ "success": true, "data": { "status": "ok", "checks": { "database": "not_configured" }, … } }`
