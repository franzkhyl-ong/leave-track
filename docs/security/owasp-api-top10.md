# OWASP API Security Top 10 (2023) — LeaveTrack review

TASK-028 (EPIC-3). Every API route reviewed against the
[OWASP API Security Top 10 — 2023](https://owasp.org/API-Security/editions/2023/en/0x11-t10/):
how LeaveTrack handles each risk, and the tests that prove it. Server actions (sign-in) are
covered too — they are the app's other way in.

**Summary:** every risk is handled. Every answer but API7 (a code review — there is nothing to test
when no user-supplied address is ever fetched) has tests, and the key defences were broken on
purpose to prove those tests catch it (the mutation checks in each task's retro). Open items are
linked to the backlog.

| # | Risk | How LeaveTrack handles it | Proven by |
| --- | --- | --- | --- |
| **API1** | Broken object-level authorization | Every query is scoped in SQL to who may see the row (AGENTS.md rule 1): your own requests, your direct reports, HR's queue (never your own). Decisions lock the row through the same scope (none → 403), and the `guard_decision` trigger re-checks the decider. A page cursor is a position, never a permission. | `db/team-queue`, `db/decisions`, `db/my-leave` (another person's cursor), `decision-api` |
| **API2** | Broken authentication | Emailed one-time codes (Supabase Auth, server-side only); opaque sessions stored as SHA-256, 8 h, revocable, the role read from `users` every request (ADR-E003); ended sessions and old sign-in attempts are deleted daily (TASK-031). Sign-in limits per address and network, per network, per address ceiling (TASK-027); no account enumeration in words or timing. | `sign-in`, `db/sessions` (forced races, attacker vs owner), `auth-hardening`, `proxy`, `db/prune` |
| **API3** | Broken object property-level authorization | Request bodies accept only their own fields — anything else is a 400 naming it (`bodyObject`, strict schemas). The acting user always comes from the session, never the body: a `userId` on a submission, or a `changedBy` / `approverId` anywhere, is refused (a policy change's `userId` is the *employee* being changed, and HR may set it). Responses are built from named columns in each query (no `select *` passed through) — by review. | `leave-requests-api`, `decision-api`, `policies-api`, `staff-import-api` ("Unknown field") |
| **API4** | Unrestricted resource consumption | Per-user limits on writes (20 submissions an hour, 120 decisions per 10 minutes → 429 with Retry-After); bodies capped and counted as they arrive (16 KB, 512 KB for policies, ~1 MB for the staff CSV → 413); every input has a length limit (table below); query strings ≤ 2 KB; lists paged (20 / 100 a page); the staff import capped at 5,000 rows; browser error reports are public but strict (≤ 16 KB, fixed fields with maximums), the browser sends at most 5 a page, and at most 10 a minute and 100 a day per instance reach Sentry, apart from the server errors' share (TASK-032). | `db/rate-limits`, `api-body`, `proxy`, `staff-import`, `db/my-leave` |
| **API5** | Broken function-level authorization | Role rules in one place (`ROUTE_ROLES`, `lib/auth/access.ts`), enforced by the proxy and re-checked in every handler (HR-only: audit, policies, staff import, test error). | `access`, `proxy`, each `*-api` test's 403 cases |
| **API6** | Unrestricted access to sensitive business flows | Sign-in and submissions are rate-limited (API4); a decision is final once made (trigger); the staff import needs a preview fingerprint, keeps 2 HR admins and refuses a file marking > 10 % as leavers. | `db/decisions`, `db/staff-import`, `db/rate-limits` |
| **API7** | Server-side request forgery | No request leaves the server to an address a user supplies. Outbound calls go only to fixed services: Supabase, Sentry (its DSN), Gmail SMTP. | Review — no user-controlled URL anywhere (`grep fetch(` in `app/`, `lib/`) |
| **API8** | Security misconfiguration | Security headers on every response (HSTS, nosniff, `frame-ancestors 'none'`, referrer, permissions, COOP) and a per-request CSP: pages allow only scripts carrying that request's nonce (TASK-029), and API responses allow nothing (`default-src 'none'`); no CORS headers; writes must come from the app's own origin (`Origin` / `Sec-Fetch-Site`, else 403); unsupported methods → 405 with `Allow`; errors never leak internals (one envelope, unexpected errors are `INTERNAL`); RLS on every table with no policies; the app connects as a role that owns nothing (ADR-E004). | `security-headers`, `csp`, `proxy`, e2e (headers, 405, cross-site 403, no CSP violation on any page, an injected script blocked), `db/app-role` (grant matrix), `api-handler-reporting` |
| **API9** | Improper inventory management | Every API route and its methods are listed in `lib/api/routes.ts` (below); a test checks the list against the route files. One deployment, no old API versions; previews get no database (ADR-E004). | `api-routes` |
| **API10** | Unsafe consumption of APIs | The one third-party answer that decides anything — Supabase's code check — is not trusted alone: the verified email must match, and a `users` row must exist and be current, before a session starts. Sentry and SMTP failures are swallowed and never affect a response. | `sign-in` (the email must match); `mailer`, `monitoring` (failures never throw) |

**SQL injection** (part of API8 / the classic OWASP Top 10): every query uses tagged-template
parameters (`sql\`… ${value}\``). A lint rule (`eslint.config.mjs`) rejects `.unsafe()` and a
template or `+` passed straight to `sql(…)`/`tx(…)` in app code — not a string built earlier and
passed by name, so review still matters — and `tests/db/injection.db.test.ts` sends classic payloads through every
input against real Postgres — each is refused by validation or stored as exact text.

## Route inventory

| Route | Methods | Who | Origin check |
| --- | --- | --- | --- |
| `/api/health` | GET | anyone | — (read) |
| `/api/jobs/accrual` | GET, POST | Vercel Cron (`Authorization: Bearer CRON_SECRET`) | exempt — a server, not a browser |
| `/api/jobs/prune` | GET, POST | Vercel Cron (`Authorization: Bearer CRON_SECRET`, the same check: `lib/api/cron.ts`) | exempt — a server, not a browser |
| `/api/leave-requests` | GET, POST | any signed-in person (own data) | POST |
| `/api/leave-requests/:id/decision` | POST | manager (direct reports), HR (people with no manager) | yes |
| `/api/audit/:userId` | GET | HR | — (read) |
| `/api/policies` | PUT | HR | yes |
| `/api/staff/import` | POST | HR | yes (a multipart form — the one write a cross-site form could send) |
| `/api/client-errors` | POST | anyone — a browser reporting an error (TASK-032) | yes |
| `/api/auth/sign-out` | POST | anyone — ends only the cookie's own session, then 303 → `/login` (a plain form post: it works once the session has ended too) | yes |
| `/api/ops/test-error` | POST | HR | yes |
| Sign-in (server actions on `/login`) | POST | anyone | Next.js's own Origin check |

## Input limits

| Input | Limit |
| --- | --- |
| Request body | 16 KB (submit, decide, test error); 512 KB (policies); ~1 MB (staff CSV upload) |
| Query string | 2 KB; unknown parameters ignored |
| Path ids, user and leave-type ids | UUID |
| Dates | `YYYY-MM-DD`, year ≥ 0001 |
| Leave reason, rejection reason | 1–500 characters, no control characters (Postgres can't store NUL) |
| Status, view, scope, mode, decision | fixed values |
| Page cursor / size | ≤ 200 base64url characters, a real timestamp and UUID / 1–100 |
| Policy changes | 1–1,000 per save; rates 0–5 in 0.01 steps |
| Staff CSV | ≤ 1 MB, ≤ 5,000 rows; names ≤ 200 characters, no control characters; emails ≤ 254 |
| Sign-in | email ≤ 254 (320 raw); code: 6 digits (32 raw) |

## Not covered here

- **`Allow` headers are answered before sign-in**, so anyone can learn which methods a route takes.
  Accepted: the inventory is public in the repository and says nothing about data.
- **Styles may still be inline** (`style-src 'unsafe-inline'`) — an injected style can't run code (#58).
- **Browser-side errors** aren't tracked — TASK-032 (#52).
- **Infrastructure** (TLS, DDoS protection) is Vercel's and Supabase's.
