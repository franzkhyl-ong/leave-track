# LeaveTrack

Self-service leave management: employees request leave and check balances, managers approve
their direct reports' requests, and HR gets an auditable decision record.

> **Status: features done, not production-ready.** EPIC-1 (US-01 to US-08) is complete and every page
> reads Postgres, but sign-in is still a **mock**: pick any role on `/login`. Real authentication and
> the rest of the road to production are EPIC-2 (`docs/dev-tasks/epic-2-production-readiness-tasks.csv`).

## Quick start

Requires **Node 24** (`.nvmrc`).

```bash
npm install
npm run dev
```

Open <http://localhost:3000>, choose **Employee**, **Manager** or **HR Admin**, and continue.
No environment variables or external services are needed.

| Sign in as              | You'll see                                     |
| ----------------------- | ---------------------------------------------- |
| Employee (Maya Santos)  | Dashboard, balance, request form, own requests |
| Manager (Daniel Okafor) | + Approvals queue for his 5 direct reports     |
| HR Admin (Priya Raman)  | + Audit report and leave policies              |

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

Copy `.env.example` to `.env.local` when you need to override defaults. Every variable is
optional on Day 0 and documented in that file; `lib/env.ts` validates them at runtime.

- `APP_ENV` — `development | staging | production`. When unset it is inferred and fails closed:
  `VERCEL_ENV` on Vercel, otherwise **any production build (`next start`, Docker) counts as
  production**. Mock sign-in is never available in production, and the `mock-role` cookie is
  ignored there. To try a local production build with demo sign-in, run
  `APP_ENV=development npm start` (or set it in `.env.local`).
- `ENABLE_MOCK_AUTH` — demo sign-in is on by default only in development. Staging/preview
  deployments must opt in with `ENABLE_MOCK_AUTH=true`.
- `DATABASE_URL` — Supabase **pooler** URL (port 6543). When set, `/api/health` pings the DB.
- `DIRECT_URL` — direct connection for migrations only.

## Local database (optional)

**Your own leave is real data:** the balance, My requests, Request leave and the dashboard's
"My balance" / "Recent requests" read Postgres, and submitting writes to it (TASK-011/012).
Without `DATABASE_URL` those pages show a "The database isn't configured" error state instead.
Approvals, the nav badge and the manager dashboard read Postgres too (TASK-013), and approving or
rejecting writes the decision, the balance change and the audit row (TASK-014). The HR audit
report, leave policies and HR dashboard panel read it as well (TASK-015) — no page reads mock data.
The mock users' IDs match the seed, so sign in with any role once the database is seeded.

With the Supabase CLI:

```bash
npm run db:start   # prints local credentials
npm run db:reset   # applies supabase/migrations + supabase/seed.sql
```

Then set `DATABASE_URL` in `.env.local` to the local pooler URL printed by `db:start`
(port 54329) and check <http://localhost:3000/api/health>.

Or with plain Docker (reuses the test container):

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

## Mobile end-to-end tests

`npm run test:e2e` (Playwright, Chromium) checks the submit form and the balance page on a 375px
iPhone profile and a 320px phone: no horizontal scroll, touch targets of at least 40px, the bottom
nav, and an axe accessibility scan (US-06). It builds the app, starts it on port 3100 with the mock
sign-in, and rebuilds a `leavetrack_e2e` database from the seed on the same server as the database
tests:

```bash
npx playwright install chromium   # once
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:55432/postgres npm run test:e2e
```

Locally it reuses a server already running on port 3100 — stop it first if you changed code.

CI runs the same suite against a Postgres service container before migrations can be pushed.

`supabase/seed.sql` is generated from `lib/mock/fixtures.ts`. After changing fixtures, run
`npm run db:seed:generate`; `npm test` fails if the two drift apart.

## Project layout

```
app/(auth)/login     Mock sign-in (server action sets the mock-role cookie)
app/(app)/…          Authenticated pages inside the app shell
app/api/health       Liveness/readiness probe
components/ui        Design-system primitives (Tideline)
components/layout    App shell: sidebar, top bar, bottom nav, drawer
components/leave     Domain components (balance card, request form, approval card, …)
lib/auth             Route rules (proxy + pages) and session helpers
lib/api              Error codes, response envelope, route wrapper
lib/db               Pooled Postgres client (lazy)
lib/mock             Fixtures (generate supabase/seed.sql) + the mock sign-in user per role
proxy.ts             Route guard (Next.js 16 proxy)
supabase/            Migrations, seed, CLI config
knowledge/           Standards, design system, prompt templates, patterns
```

## Contributing

Read [`AGENTS.md`](./AGENTS.md) first. Commits follow Conventional Commits; the pre-commit hook
lints and formats staged files. CI runs lint, format check, typecheck, tests, build and
`npm audit`, then applies migrations on `main` once Supabase secrets are configured.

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

## Health check

`GET /api/health` → `{ "success": true, "data": { "status": "ok", "checks": { "database": "not_configured" }, … } }`
