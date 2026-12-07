# Handoff brief — LeaveTrack (as of 2026-12-06, after TASK-033)

A starting point for a new session (human or AI) picking this project up. Read this, then
`AGENTS.md`. History lives in `knowledge/retros/2026-11-24-day0-validate.md`; open work in
`knowledge/backlog.md`; decisions in `docs/arch-docs/ADR-LeaveTrack-*.md`.

---

## 1. What this is

LeaveTrack replaces an email-and-spreadsheet leave process. Employees submit leave requests and
see their balances; managers approve only their direct reports; HR gets an auditable record kept
for 3 years, imports the staff list, sets accrual rates, and reviews people with no manager.

It is a **showcase of an AI-assisted development workflow** for a presentation. It runs for real
(real sign-in, database, daily accrual job, email, monitoring) on **free tiers, with no domain**.
The hypothetical staff are in the Philippines.

|            |                                                                                                                                                                                                                                              |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Live site  | <https://leave-track-plum.vercel.app> (use this main domain; deployment-specific `leave-track-<hash>-leavetrack-demo.vercel.app` URLs are frozen snapshots, and Vercel requires a login to view them)                                        |
| Health     | `/api/health` → `version` = the deployed commit                                                                                                                                                                                              |
| Repo       | <https://github.com/franzkhyl-ong/leave-track>; `main` is protected: PRs plus 3 required CI checks (since TASK-033: "Lint · Typecheck · Unit tests", "Database migrations & schema", "Build · End-to-end (Playwright)")                      |
| Hosting    | Vercel Hobby (`sin1`) + Supabase Free (Singapore)                                                                                                                                                                                            |
| Email      | Supabase Auth sends sign-in codes through Gmail SMTP; the app sends notifications through Gmail SMTP (nodemailer)                                                                                                                            |
| Monitoring | Sentry Developer (free): error tracking plus the `accrual-job` cron monitor                                                                                                                                                                  |
| Demo staff | Plus-addresses of the owner's single Gmail inbox (`yourname+bea@gmail.com`, …). The personalised CSV lives at `~/Downloads/demo-staff.csv` and is **never committed**; the repo keeps `yourname` placeholders in `docs/demo/demo-staff.csv`. |

**Stack:** Next.js 16.4.6 (App Router, React 19, strict TypeScript, `proxy.ts` on Node), postgres.js
3.4.9 through Supavisor as the non-owner role `leavetrack_app`, zod 4, Tailwind v4 ("Tideline"
tokens), pino, Vitest + Testing Library, Playwright + axe, Supabase CLI 3.3.0, nodemailer 10.6.2.

---

## 2. Status: everything planned is done

**EPIC-1** (`docs/dev-tasks/epic-1-leave-request-tasks.csv`) and **EPIC-2**
(`docs/dev-tasks/epic-2-production-readiness-tasks.csv`) are complete and merged. **EPIC-3**
(`docs/dev-tasks/epic-3-polish-tasks.csv`, polish and hardening) is complete and merged: TASK-026 to
TASK-033 (PRs #13 and #15–#21). **EPIC-4** (`docs/dev-tasks/epic-4-brand-and-demo-tasks.csv`, brand
and demo features for the presentation, Wed 2026-12-09) is complete: TASK-034–043 merged
(PRs #22–#32), plus TASK-044 (calendar file, next-leave countdown) on its branch until merged. See the table below.

| Task         | What                                                                                                                                                                                                                                                                                     | Notes                                      |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Day 0        | Scaffold, design system, AGENTS.md, knowledge/                                                                                                                                                                                                                                           | mock auth, since replaced                  |
| TASK-010–015 | DB layer, submit, My requests and balance, approval queues, decisions, audit report                                                                                                                                                                                                      | EPIC-1                                     |
| TASK-016     | Mobile pass (320/375 e2e + axe)                                                                                                                                                                                                                                                          |                                            |
| TASK-017     | Monthly accrual (`accrual_runs` ledger, daily cron 00:05 UTC)                                                                                                                                                                                                                            | ADR-E002                                   |
| TASK-018     | Unpaid leave never balance-checked                                                                                                                                                                                                                                                       |                                            |
| TASK-019     | Real sign-in: emailed 6-digit code (Supabase Auth), opaque DB sessions                                                                                                                                                                                                                   | ADR-E003                                   |
| TASK-020     | Staff import (CSV, preview/apply, leavers marked with `deactivated_at`)                                                                                                                                                                                                                  |                                            |
| TASK-021     | Production on free tiers; `leavetrack_app` role; CI `db push`                                                                                                                                                                                                                            | ADR-E004, `docs/runbook-production.md`     |
| TASK-022     | HR edits accrual rates (0–5/month), permanent `policy_changes` history                                                                                                                                                                                                                   | PR #9                                      |
| TASK-023     | Sentry errors (own scrubbed reporter, no SDK), accrual monitor, missed months caught up (≤ 12), HR "Send a test error"                                                                                                                                                                   | ADR-E005, PR #10                           |
| TASK-024     | Keyset paging (My requests 20, audit 100); load test: 800 staff, p95 13 ms locally, about 130–150 ms in production                                                                                                                                                                       | `docs/perf/TASK-024-load-test.md`, PR #11  |
| TASK-025     | Email notifications: approver on submit, employee on decision; sent after commit and response                                                                                                                                                                                            | ADR-E006, PR #12                           |
| TASK-026     | EPIC-3: UI polish — reject focus, no false 0 counts, error wording, phone tab grid, HR tile link, no Unpaid rows; checked on an iPhone 15                                                                                                                                                | PR #13                                     |
| TASK-027     | EPIC-3: sign-in limits per address and network (no colleague lockouts), per-user API limits → 429; networks stored only as keyed hashes                                                                                                                                                  | ADR-E003 amendment, PR #15                 |
| TASK-028     | EPIC-3: API hardening against the OWASP API Top 10 — origin check (403), body caps (413), strict bodies, input limits, 405s, no-unsafe-SQL lint, injection suite                                                                                                                         | PR #16, `docs/security/owasp-api-top10.md` |
| TASK-029     | EPIC-3: nonce-based Content-Security-Policy — a fresh nonce per request from the proxy, no inline scripts; every page rendered per request; zod `jitless` in the browser                                                                                                                 | PR #17                                     |
| TASK-030     | EPIC-3: graceful database outage — 503 + Retry-After instead of 500, a "temporarily unavailable" page in ~3 s, one grouped Sentry report; checked against a real Supabase pause                                                                                                          | PR #18                                     |
| TASK-031     | EPIC-3: daily prune job — old sessions, sign-in attempts and rate-limit windows deleted at 18:00 UTC; protected like accrual; failures reach Sentry (the free plan's one cron monitor stays on accrual)                                                                                  | PR #19                                     |
| TASK-032     | EPIC-3: browser errors reach Sentry through our own endpoint — scrubbed, path only, no SDK, CSP unchanged, 626 bytes a page within a script budget                                                                                                                                       | PR #20                                     |
| TASK-033     | EPIC-3: every page checked at tablet and desktop widths, light and dark (axe) in CI; the app built once in CI. **AC3 "CI no slower" not met** (+~20 s, 146 s a run) — measured, reported, and the coverage chosen over it (#63)                                                          | PR #21                                     |
| TASK-034     | EPIC-4: the company palette (logo-blue buttons with midnight text, links `#0073A8`, midnight dark mode) and a light / dark / match-my-device toggle — a cookie the server renders, no script                                                                                             | PR #22                                     |
| TASK-035     | EPIC-4: a manager's team calendar — a month of direct reports' approved and pending leave (grid from 768 px, day list on phones), scoped in SQL; Philippine "today"; #64 (40 px controls at 1024 px)                                                                                     | PR #23                                     |
| TASK-036     | EPIC-4: employees cancel their own pending requests — a `cancelled` status with its own audit row, never a delete; only the requester, only from pending (DB trigger); out of the queue and pending days                                                                                 | PR #24                                     |
| TASK-038     | EPIC-4: Philippine time everywhere — times shown as PHT, a moment's day in Manila, the audit report's day filters and "Decided this month" in Asia/Manila; storage, cursors, cron and the accrual month stay UTC                                                                         | PR #25                                     |
| TASK-037     | EPIC-4 (stretch): HR downloads the audit report as CSV — the report's own query in keyset batches, streamed; formulas defused (#49), BOM, times ISO +08:00; HR only, 10 an hour                                                                                                          | PR #26                                     |
| TASK-039     | EPIC-4 (owner request): a Calendar for everyone — your own leave; managers get Mine / My team tabs, the team view including the manager ("You"); scope in SQL, no route rule                                                                                                             | PR #27                                     |
| TASK-040     | EPIC-4 (owner request): HR's Calendar gets "People I review" — everyone with no manager, plus "You" — the same scope as HR's approval queue; not org-wide on purpose (#68)                                                                                                               | PR #28                                     |
| TASK-041     | EPIC-4 (owner's first try): a page for each request (`/requests/<id>`) — facts, decision, its audit history, Cancel or Review; visible to the requester, their manager, the decider and HR (scope in SQL); calendar entries, My requests, approval cards and the audit report link to it | PR #30                                     |
| TASK-042     | EPIC-4 (owner request): demo polish — who else is off on a manager's pending cards, "Waiting N days" / "Starts tomorrow" badges (Philippine days), HR's rates a year, the request page's "Days" label                                                                                    | PR #31                                     |
| TASK-043     | EPIC-4 (owner request): a manager's home tile says "N waiting 3+ days · N start by tomorrow" (the cards' own rules, one definition, counted in SQL); a request's history as a timeline                                                                                                   | PR #32                                     |
| TASK-044     | EPIC-4 (owner request): "Add to calendar" on approved requests (an .ics file through the request page's own scope, 30 an hour, migration adds the action) and a "Your next leave" countdown on everyone's home                                                                           | PR (after #32) — **migration**             |

**EPIC-5** (`docs/dev-tasks/epic-5-cto-tasks.csv`, compensatory time off) is **built on four stacked
branches (TASK-045 → 048), none merged** — migrations must not reach production before the demo (merging into `main`
pushes them). Merge order: TASK-045 → 046 → 047 → 048, after the presentation, **together**:
merging TASK-045 alone shows everyone a CTO card they can't earn or use (the reference row can't be
cheaply un-inserted — migrations are forward-only). **How to merge:** open ONE pull request from
`feat/TASK-048-cto-spend-and-audit` into `main` (it contains all four), so CI pushes the six
migrations (`20261208000200`–`000700`) in one run; review it through the stacked compares (045 vs
`main`, 046 vs 045, …). Don't squash-merge a lower branch: it breaks the stack. If any later-dated
migration reaches `main` first, rename the six EPIC-5 files to later timestamps before merging
(none has been applied anywhere), or `supabase db push` may refuse them as out of order. Before demoing CTO, re-date the seed's credits
(one expires 20 Dec 2026). Four tasks, about 3 days. Owner's rules: 3-month expiry, half-day
minimum, earn before use. Backlog #70; US-11 proposed in `docs/traceability.md` §5.

**Production runbook** (`docs/runbook-production.md`):

- Steps 1–10 are done and verified live: health ok, accrual cron, demo import, Sentry test error and `accrual-job` check-ins.
- **Step 12 (`CLIENT_KEY_SECRET`) is the owner's to do** — optional (production falls back to
  `CRON_SECRET`), but one secret per purpose is cleaner.
- **Step 11 (SMTP for notifications) is the owner's to do.** Add `SMTP_USER` and `SMTP_PASSWORD` in Vercel (Production, Sensitive), redeploy, then submit as Bea and check Andrea's email. Check it's done before relying on notification emails in the demo.

---

## 3. The workflow (keep it exactly)

The project uses an **E→P→A→V** cycle through slash commands in `.claude/commands/`.

1. **`/evaluate TASK-0xx '<csv path>'`**
   - graphify query, then the CSV row, AGENTS.md, ARCH/ADRs, knowledge/ and backlog, then output the
     EVALUATE SUMMARY.
   - This project adds a **numbered "Decisions for you" list**: options a/b/c, with **a = recommended**,
     each with a one-line why.
   - The owner usually answers "1.a recommended 2. a recommended …", or asks questions first ("is this
     in the PRD/BRD?", "implications for the demo?"). Answer those honestly before planning.
2. **`/plan`**
   - A numbered blueprint, file lists, blast radius and constraints.
   - New packages get exact versions from `mcp__nexus__resolve_package_versions`: never `latest`, ranges or betas.
3. **`/apply`**
   - Implement the plan in order; stay in scope; flag deviations.
   - Finish with APPLY COMPLETE and say what the owner must do by hand. **Secrets go website to website, never into chat.**
4. **`/validate`**, which always includes:
   - **Acceptance criteria:** check each one.
   - **Graph:** the graphify blast-radius query.
   - **Mutation checks:** a Python script in the scratchpad that breaks each guard and confirms a test fails.
   - **Real-environment proof:**
     - the production build (`npm run build` + `next start`) as `leavetrack_app`;
     - fake or local endpoints: a fake Sentry HTTP server, Supabase's Mailpit, k6;
     - a browser audit at 320/375/768/1024/1440 × light/dark with axe and 40px touch targets.
   - **Paperwork:** fix BLOCKER/FIX NOW items, set the CSV status to Done, add a retro section, apply
     backlog changes, record any pattern in `knowledge/patterns/implement-and-test.md` (8a–8k so far).
   - **Human acceptance (since TASK-041):** end with a 3–5 step **"Try it yourself"** checklist for the
     owner on the live site after merging, each step tied to an AC, at least one negative. Everything
     above it is the AI checking its own work; this is the training's human layer, made deliberate.
   - **Close:** end with VALIDATE COMPLETE.
5. **`/commit`, `/code-review`, then fixes, commit and push** — the usual request is "commit then
   code-review then push pr link":
   1. Commit and **confirm it succeeded** before launching the review: commitlint rejects capitalised subjects.
   2. Run the `code-reviewer` agent in the background.
   3. Relay its Repo Context and findings.
   4. Apply the fixes as a second `fix(...)` commit (the owner has approved this each time).
   5. Push, and give the PR link.
6. **PR:** the **`gh` CLI is not installed**, so give `https://github.com/franzkhyl-ong/leave-track/pull/new/<branch>`
   plus a ready-to-paste title and body (body ends with "🤖 Generated with [Claude Code](https://claude.com/claude-code)").
   The owner merges. Then sync `main`, check the main CI run (the GitHub API works without `gh`), and
   start the next task from the new `main`.

**Git and commit rules:**

- Branches: `feat/TASK-0xx-…`, `fix/…`, `docs/…`. One task per PR. Never work on `main`.
- Conventional Commits with a **lower-case subject** (e.g. `feat(policies): let HR …`).
- Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **Stage files by name**, never `git add -A`. Scan the staged diff for secrets and real Gmail addresses.
- Never `--no-verify` or `--amend` unless asked. Commit only when asked; push only when asked.
- `graphify-out/` stays untracked (backlog #10).

**How to talk to the owner:**

- They are not a Supabase/Vercel/Sentry expert. Give click-by-click steps, say where each value
  comes from, and say which are secrets.
- Recommend one option and explain trade-offs briefly. They often check "is this in the BRD/PRD?"
  and "what does it mean for the demo?"
- Use they/them pronouns.

---

## 4. Local tooling and gotchas

```bash
npm run db:test:up        # throwaway Postgres 17 on :55432 (docker: leave-track-test-db)
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:55432/postgres npm run test:db
CI=1 TEST_DATABASE_URL=… npx playwright test   # e2e builds and starts the app on :3100 as leavetrack_app
npm run test:load         # TASK-024: local only, ~10 min, k6 in Docker (grafana/k6:2.4.0 pinned by digest)
npx -y supabase@3.3.0 start|stop|db reset      # full local Supabase incl. Mailpit (web :54324, SMTP :54325)
```

- **Gates:** `npm run lint`, `format:check`, `typecheck`, `test`, `test:db`, `test:e2e`, `build`, and `npm audit`.
  Last counts (TASK-044): 847 unit, 298 DB and 199 e2e tests; on the TASK-048 branch: 906 unit, 353 DB, 215 e2e.
- **App role password on test servers:** `test-app-role-password`. Mint real sessions by inserting
  `sessions(token_hash = sha256(token))`, as in `tests/support/sessions.ts`.
- **Scratch work** goes in the session scratchpad or `coverage/…` (git-ignored), never in the repo.
- **Docker Desktop on this Mac drops connections** when many virtual users each reconnect. The load
  runner starts `next start --keepAliveTimeout 75000`. Downloading a native k6 binary was **denied** by
  the permission classifier, so use the pinned Docker image.
- **postgres.js sends `${x}::timestamptz` parameters through a JS Date**, which keeps only milliseconds.
  Compare cursors as `::text::timestamptz` (pattern 8j).
- **Supabase CLI 3.3.0:**
  - `db push` needs `--remote=<session-pooler-url> --yes`;
  - `[local_smtp]` replaces `[inbucket]`, and `smtp_port = 54325` is set;
  - its local stack prints demo keys, which are not secrets but shouldn't be echoed anyway.
- **Production DB URL format:** `postgresql://leavetrack_app.<ref>:<pw>@aws-1-ap-southeast-1.pooler.supabase.com:6543/postgres`.
  CI's `SUPABASE_DB_URL` is the Session pooler on port 5432.
- **Supabase Free pauses after about a week idle.** Restore it before presenting. The next accrual run catches up missed months.
  While paused, the site shows "LeaveTrack is temporarily unavailable" (TASK-030) and recovers by itself within ~10 s of a restore.
  The pooler's log line for a pause is `XX000` "(ENOTFOUND) tenant/user leavetrack_app.<ref> not found" — not a wrong username.

---

## 5. Demo checklist (before presenting)

1. Supabase dashboard: if the project is **Paused**, Restore it (a few minutes).
2. `https://leave-track-plum.vercel.app/api/health` should show `"database": "ok"` and the latest version.
3. Sign in once as each persona (HR: Isabel; manager: Andrea; employee: Bea). Codes expire after 10 min; 3 codes per 15 min per address.
4. **Monitoring demo:** mark the last `MonitoringTestError` issue **Resolved** in Sentry first, then
   during the talk press **Home → Monitoring → Send a test error** (as HR). A new issue and an email arrive within a minute.
5. **Notifications demo** (once runbook step 11 is done): submit as Bea, and Andrea's email arrives; decide as Andrea, and Bea's arrives.
6. **Talking points with evidence:**
   - 800 staff at p95 13 ms (`docs/perf/…`);
   - scoped approvals enforced in SQL plus DB triggers;
   - an append-only audit log;
   - the app runs as a non-owner DB role;
   - every task went E→P→A→V with mutation-tested guards and code review (retro file).

---

## 6. Open items and possible next steps

EPIC-3 (`docs/dev-tasks/epic-3-polish-tasks.csv`) is complete: TASK-026 to 033. A next epic would
start from the backlog below (each item says where it came from), planned the same way.

**Presentation prep** is best done in a fresh chat that reads this brief, `docs/traceability.md`,
the ADRs, `docs/security/owasp-api-top10.md`, `docs/perf/TASK-024-load-test.md` and the retro —
the documents are the source of truth for "how" and "why".

Still unscheduled in `knowledge/backlog.md`: data design decisions (#41, #47, #48, #51, #34),
small items (#10, #12, #23, #25, #29, R6, R7, #53) and the "real launch only" items (#50, #54, #55,
#56, #60, #61, #62, #46), which need paid tiers or a domain.

**Housekeeping:**

- The repo was on `main` (up to date) when this was written.
- A short "TASK-025 confirmed live" docs note could be added once runbook step 11 is verified,
  like the TASK-021 close note.

---

## 7. Where things are

| Need                                                        | Look at                                                                                                                                        |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Rules for contributors                                      | `AGENTS.md`, `knowledge/rules/coding-standards.md`                                                                                             |
| Why something is the way it is                              | `docs/arch-docs/ADR-LeaveTrack-E001…E006`                                                                                                      |
| How each epic and task traces to the BRD/PRD and standards  | `docs/traceability.md`                                                                                                                         |
| What happened in each task (decisions, validation, reviews) | `knowledge/retros/2026-11-24-day0-validate.md`                                                                                                 |
| Test and validation patterns learned (8a–8k)                | `knowledge/patterns/implement-and-test.md`                                                                                                     |
| Open work, by ID (next free ID: **#74**)                    | `knowledge/backlog.md`                                                                                                                         |
| Production setup and troubleshooting                        | `docs/runbook-production.md`                                                                                                                   |
| Design system                                               | `knowledge/design-system.md`                                                                                                                   |
| Data access                                                 | `lib/data/*` (SQL plus business rules), `lib/notifications/*`, `lib/monitoring/sentry.ts`                                                      |
| Access rules                                                | `lib/auth/access.ts` (`ROUTE_ROLES`), `proxy.ts`, `lib/auth/session.ts`                                                                        |
| Schema                                                      | `supabase/migrations/*` (forward-only), with assertions in `tests/db/schema.db.test.ts` and the grant matrix in `tests/db/app-role.db.test.ts` |
