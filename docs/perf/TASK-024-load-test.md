# Load test — 800 staff, p95 under 500 ms (TASK-024)

**Result: PASS.** With 800 staff online, the balance and request-list endpoint answered in
**13 ms at p95** (25 ms at p99) on a local production build, with **0 errors** in 87,876 requests.
With the live site's network time added (113 ms at p95 from the Philippines), production should
answer in **about 130–150 ms at p95** — well inside the 500 ms target.

The targets are from the originals: BRD — "must support 800 concurrent staff without
degradation"; PRD — "p95 API response time under 500ms for balance and request-list endpoints".

## Setup

| | |
| --- | --- |
| Where | A "staging-equivalent" on a developer machine (there is no staging project — ADR-LeaveTrack-E004) |
| Machine | Apple M5, 10 cores, 16 GB, macOS 26.6; Docker 29.6.2 |
| App | `next build` + `next start` (Next.js 16.4.6, Node 24.18), `APP_ENV=production`, one process |
| Database | PostgreSQL 17.11 (Docker), connected as `leavetrack_app` with production's pool: 5 connections |
| Data | `leavetrack_load`: every migration + the demo seed + a synthetic org — 800 staff (2 HR, 60 managers, 738 employees), 3 years of history: 24,011 requests, 47,787 audit rows, Vacation/Sick policies and balances. All `@load.example.com`. |
| Sign-in | 800 real sessions, one per person (a session row holding the token's hash, as sign-in creates) |
| Tool | k6 2.4.0 (`grafana/k6:2.4.0`, pinned by digest) in Docker |

## Load model — "800 staff online"

800 virtual users, each with its own session. A user opens **My requests**
(`GET /api/leave-requests?scope=mine`, which returns the request list **and** the balances — the
two endpoints the PRD names are one call), then 30% of the time the next page and 20% of the time
the Approved tab, then pauses **5–15 s** like a person reading. Ramp to 800 over 2 minutes, hold 5
minutes. Pass mark: p95 < 500 ms and errors < 1%.

That is the BRD's "800 concurrent staff": all of them using it at once, not 800 requests in the
same millisecond. A **spike** follows for information — 200 users with no pause for 30 s,
hammering the endpoint as fast as it answers.

## Results

| 800 staff online (≈ 160–180 requests/s) | p50 | p95 | p99 | max | errors |
| --- | ---: | ---: | ---: | ---: | ---: |
| **After** (this task: pages of 20) | 6 ms | **13 ms** | 25 ms | 206 ms | 0% |
| — My requests + balances | 6 ms | 14 ms | 27 ms | | |
| — Older page (cursor) | 5 ms | 11 ms | 20 ms | | |
| — Approved tab | 5 ms | 12 ms | 20 ms | | |
| Before (`main`: every request in one response) | 7 ms | 16 ms | 28 ms | 358 ms | 0% |

| Spike: 200 users, no pause (≈ 1,400 requests/s) | p50 | p95 | p99 |
| --- | ---: | ---: | ---: |
| After | 138 ms | 168 ms | 203 ms |
| Before | 142 ms | 172 ms | 210 ms |

Paging cut each response from **23.1 KB to 15.0 KB** (20 requests instead of a person's whole
history) — the saving grows with every year of history, which is what #22 was about.

**Network (live site):** p95 113 ms — see [Production network time](#production-network-time).

### Query plans (one person with ~30 requests; median of 5)

| Query | Time | Plan |
| --- | ---: | --- |
| My requests, page 1 (21 rows) | 0.15 ms | index → small sort → limit |
| My requests, page 2 (cursor) | 0.16 ms | same |
| Tab counts (`group by status`) | 0.08 ms | index |
| Balances with pending days | 0.05 ms | index |
| Audit report, one employee | 0.14 ms | index |
| Audit report, everyone, page 1 (of 47,787) | 34 ms | reads all matches — the "of N" count needs them |

The new index `(user_id, created_at desc, id desc) where not is_deleted` hardly matters at 30
requests a person (0.20 → 0.15 ms) — a sort of 30 rows is free. It is there for long histories:
for a person with 3,030 requests, page 1 takes **0.30 ms without it and 0.01 ms with it**, and
every later page is the same short index read. The unfiltered audit report is the one query that
grows with the organisation (about 0.7 ms per 1,000 records); it is HR-only and still far inside
the target.

## What this proves — and what it doesn't

- **Proves:** the app's own work — routing, session lookup, the queries, JSON — stays around 10 ms
  at 800 staff with three years of history, on **one** Node process with **5** database
  connections. Vercel runs many processes, so this is the pessimistic case for the app.
- **Doesn't measure:**
  - **Network time** to Vercel (Singapore) under load — measured separately, unloaded, below.
  - **Vercel cold starts**: a function that hasn't run for a while takes a few hundred ms to start.
    At 800 staff online, functions stay warm; the first request after a quiet night can be slow.
  - **Supabase Free's pooler limits**: each Vercel instance holds up to 5 connections through
    Supavisor (transaction mode). Free projects allow a limited number of pooler clients; many
    instances at once could reach it. Not reachable at the demo's scale; a real launch sizes this.
- **A test-rig detail:** the first run showed 7.85% "dial: i/o timeout" errors — every request that
  connected took ≤ 102 ms, but new connections from the k6 container to the app were dropped by
  Docker Desktop's port forwarding. Users pausing 5–15 s outlived Node's 5 s keep-alive, so each
  visit reconnected (~80 new connections/s). The local server now keeps idle connections for 75 s,
  as browsers' connections to Vercel's edge are kept; errors went to 0.

## Production network time

Measured 2026-12-02 from the Philippines against the live site
(`https://leave-track-plum.vercel.app/api/health`, version `2213fc5`): 30 requests in a row. The
health check is public and makes one database round trip (Vercel `sin1` → Supabase Singapore), so
it is the network share of any request.

| | first | p50 | p95 | max |
| --- | ---: | ---: | ---: | ---: |
| Live `/api/health` | 241 ms | 77 ms | 113 ms | 241 ms |

The first includes setting up the TLS connection (and a function start if it was cold).

**Estimate for production:** the app's own p95 (13 ms here) plus the network (113 ms) plus a few
more same-region database round trips (~1–2 ms each) — **about 130–150 ms at p95**, a third of the
500 ms target. A cold function start (a few hundred ms) can still land on the first request after a
quiet period; at 800 staff online, functions stay warm.

## A real launch would…

- Run this test against a **staging** project (its own Supabase and Vercel), not a laptop.
- Size the pool per instance against the Supabase plan's pooler limit, and watch it in Sentry.
- Use paid tiers (no project pausing; more pooler clients).
- Add a CDN-cached or streaming first paint if cold starts show up in real use.

## Re-run it

```bash
npm run db:test:up                     # the test Postgres (port 55432), if not running
npm run test:load                      # ~10 minutes: build, 800 users, results
VUS=100 HOLD=30s npm run test:load -- --no-build      # a quick check
npm run test:load -- --no-build --probe https://<your-app>.vercel.app
node tests/load/explain.mjs            # the query plans above
```

Local only — it refuses any database that isn't on this machine, and never runs in CI. Results are
written to `tests/load/.out/` (git-ignored).
