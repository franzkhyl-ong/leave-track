# Coding Standards — LeaveTrack

Expands on `AGENTS.md`. When in doubt, follow the existing code in the same folder.

## TypeScript

- `strict` + `noUncheckedIndexedAccess`. No `any`; use `unknown` and narrow.
- `import { type X }` for type-only imports (lint-enforced).
- Domain types live in `lib/types/domain.ts` and mirror the schema 1:1 (camelCase).
  View models (`*View`, `*Summary`, `*Row`) are what components receive.
- Constants that define a union are `as const` arrays (`ROLES`, `LEAVE_STATUSES`) — derive the type from them.

## API route handlers

```ts
// app/api/leave-requests/route.ts — the HTTP boundary stays thin
export const POST = withErrorHandling(async (request) => {
  const session = await requireApiSession(); // 401 envelope — never redirect() in an API route
  await claimApiRequest(session.user.id, 'submit'); // 429 over the per-user limit (TASK-027)
  // Capped at 16 KB (413), JSON only (400) — never request.json() directly (TASK-028)
  const body = await readJson(request, BODY_LIMITS.small);
  const input = leaveRequestSchema.parse(body); // a bodyObject: unknown fields → 400
  const result = await submitLeaveRequest(session.user.id, input); // lib/data/*
  return ok(result, { status: 201 });
});
```

```ts
// lib/data/leave-requests.ts — business rules + SQL, one transaction
export async function submitLeaveRequest(userId: string, input: LeaveRequestInput, sql = getDb()) {
  return sql.begin(async (tx) => {
    await tx`select id from users where id = ${userId} for no key update`; // serialise per user
    // … check-then-write rules (overlap) are race-free only behind that lock
    const [row] = await tx`insert into leave_requests (…) values (…) returning id`;
    await tx`insert into audit_log (leave_request_id, actor_id, action)
             values (${row!.id}, ${userId}, 'submitted')`;
    return row;
  });
}
```

Rules:

- Session check → validate → authorize/scope **in SQL** → write (transaction) → audit → respond.
- API routes use `requireApiSession()`; pages use `requireSession()`/`requireRole()` (they redirect).
- The acting user's ID comes from the session only — never from the request body or query.
- Data functions live in `lib/data/` and take an optional `sql` argument so `tests/db/` can pass a
  throwaway database. Route tests mock the data module; DB tests call it directly.
- A "check, then insert" rule (e.g. no overlapping requests) needs a lock taken first in the same
  transaction, or two concurrent requests both pass the check. Use `for no key update`, not
  `for update`: the latter also blocks every insert that references the row through an FK. Prove it with a test that holds the
  lock from a second connection (see `tests/db/leave-requests.db.test.ts`).
- Types shared by client and server (API results) live in `lib/types/`, never in `lib/data/`.
- Error codes: `VALIDATION_ERROR` 400 · `UNAUTHORIZED` 401 · `FORBIDDEN` 403 · `NOT_FOUND` 404 ·
  `CONFLICT` 409 · `INTERNAL` 500 · `SERVICE_UNAVAILABLE` 503. Add new codes in `lib/api/errors.ts` only.
- `AppError` messages are client-visible — never include SQL, stack traces, IDs of other users, or secrets.

- Every new route: add it to `API_ROUTES` (`lib/api/routes.ts`) with its methods, read the body
  through `readJson`/`readForm` with a `BODY_LIMITS` cap, and build its body schema with
  `bodyObject` so unknown fields are refused. `tests/api-routes.test.ts` fails until the inventory
  matches the route files. See `docs/security/owasp-api-top10.md`.

- **Content-Security-Policy (TASK-029):** built per request in `proxy.ts` (`lib/security/csp.ts`),
  never in `next.config.ts`. No inline scripts or `on*=` handlers; no `eval` in client code; every
  page renders per request (the root layout's `connection()`). The e2e suite fails on any CSP
  violation on any page.

## Scoped queries (security-critical)

```ts
// ✅ Scope in the query — a non-report's request simply doesn't exist for this manager.
const rows = await sql`
  select r.*
    from leave_requests r
    join users u on u.id = r.user_id
   where u.manager_id = ${session.user.id}
     and r.id = ${requestId}
     and not r.is_deleted`;
if (rows.length === 0)
  throw new AppError('FORBIDDEN', 'You can only act on your direct reports’ requests');

// ❌ Never: fetch by id, then compare manager_id in JS.
```

- Every read of `leave_requests` for active views includes `not is_deleted`.
- Approval queues take an `ApproverIdentity` (`{ id, role }`) built from the session, and pick
  the scope as a SQL fragment (`lib/data/team.ts`): manager → `u.manager_id = $id`; HR →
  `u.manager_id is null and r.user_id <> $id`. The badge count reuses the same fragment, so it can
  never disagree with the queue. "Decided" is `decided_by = $id` (history follows the decider).
- Opening a page to another role: re-read every string in the shared components it renders (empty
  states, hints). "Your direct reports" was wrong for HR — pass role-specific copy as a prop.
- Decisions (`decideLeaveRequest`) follow one order, in one transaction: lock the request through
  the approver's scope (`… and ${pendingScope} for no key update of r`; no row → 403) → status must
  still be `pending` (else 409) → update → balance (own leave type only, tracked types only, by the
  stored `days`) → audit row. The race test holds the row lock from a second connection
  (`tests/db/decisions.db.test.ts`).
- Only types with `tracks_balance` get balance rows; the `guard_balance_type` trigger rejects
  inserting one for any other type, or moving one to it (TASK-018). It checks rows, not the flag:
  flipping `leave_types.tracks_balance` later leaves existing rows as they are (#41). Write balances with a `join leave_types … and tracks_balance` (or check the
  locked request's `tracksBalance`), so the trigger stays a backstop, never the first line.
- Balance writes outside accrual never touch `leave_balances.updated_at` — it is the "as of the last
  accrual" date. A row created by a decision has `updated_at = null` (never accrued).
- The accrual job (`runMonthlyAccrual`, TASK-017) runs in one transaction: claim the month in
  `accrual_runs` (`on conflict do nothing`; nothing claimed → no-op) → upsert every tracked policy's
  balance → record the count on the ledger row. Never add a second path that adds accrual, and never
  check "already accrued" outside that transaction — the primary key is the guard. Tests pass `at`
  to walk months forward; the race test makes both runs queue on a ledger lock before either can
  claim (`tests/db/accrual.db.test.ts`).
- Current staff vs history (TASK-020): a read that means "who works here now" adds
  `deactivated_at is null`; a read of what happened (audit, a request's requester) doesn't, and
  surfaces `left` instead. Only `lib/data/staff-import.ts` writes `users`.
- Rate changes go through `setPolicies` (TASK-022): it locks, checks each change against the rate
  the editor showed (`expected` → 409 if it moved), refuses untracked types and leavers, skips
  same-value changes, and records every real change in `policy_changes` in the same transaction.
- Request views share one SELECT and mapper (`lib/data/request-views.ts`); add a WHERE, never a
  second copy of the columns.
- Audit reports read soft-deleted-excluded rows; nothing ever purges. The report (`lib/data/audit.ts`)
  counts the excluded ones separately (`retainedDeleted`) so HR can see they still exist.
- Date filters are Philippine calendar days (`APP_TIME_ZONE`, TASK-038), both ends included:
  `occurred_at >= ($from::date)::timestamp at time zone $zone` and
  `occurred_at < ($to::date + 1)::timestamp at time zone $zone`, the zone passed as a parameter —
  index-friendly, no casts on the column. "This month" is Manila's month the same way.
- Times people see are Philippine time: `formatDateTime` ("… PHT") and `formatDate` (a moment's
  Manila day; a calendar date as it is). Storage, page cursors, cron and the accrual period stay UTC.
- Unbounded lists are **paged with a keyset cursor** (TASK-024, `lib/validation/pagination.ts`):
  `order by t desc, id desc limit n + 1` with `and (t, id) < (cursor.at, cursor.id)` on later pages,
  `toPage()` to split off the extra row, and the cursor's timestamp from SQL
  (`to_char(… , CURSOR_AT_FORMAT)` — microseconds; a JS `Date` drops them), compared as
  `${cursor.at}::text::timestamptz` — a bare `::timestamptz` makes postgres.js send the parameter
  through a JS `Date`, rounding it to milliseconds and skipping rows. Give the order an
  index that matches it. Counts for tabs or "Showing x–y of N" come from SQL (`group by`, or
  `count(*) over ()` — window functions run before `LIMIT`), never from loading everything. A
  cursor is a position, not a permission: the scope stays in the WHERE clause. Pages link with
  plain `<Pager>` links (no client JS); a bad cursor is a 400 / an Alert with the way back.

## Database & migrations

- The app connects as `leavetrack_app` (ADR-LeaveTrack-E004). A new table gets explicit grants in its
  migration — the fewest that work — and the grant matrix in `tests/db/app-role.db.test.ts` is
  updated with it. Role creation must be race-safe (`exception when duplicate_object`): roles are
  server-wide and test databases migrate in parallel.

- New migration: `npx supabase migration new <name>` → edit the generated SQL file.
- Forward-only. Never edit an applied migration.
- Every FK gets an index if it is filtered or joined on. Name constraints explicitly.
- Keep `supabase/seed.sql` idempotent (`on conflict do nothing`) and in sync with `lib/mock/fixtures.ts`
  (the fixtures stay: they generate the seed and the unit tests' users).
- Money-like quantities (days) are `numeric`, never `float`.

## Server vs client

- Server Components by default. `'use client'` only for state, effects, or event handlers.
- Client components never import `lib/env.ts`, `lib/db/*`, `lib/logger.ts`, or `lib/mock/*`.
- Mutations from the UI go through server actions or API routes; components receive handlers via props
  (`onSubmit`, `onApprove`, `onReject`) and render `loading / success / error` from the returned result.

## Components

- File per component, named export, kebab-case filename (`balance-card.tsx` → `BalanceCard`).
- Variants via `cva`; merge classes with `cn()`.
- Props: data in, callbacks out. Collections accept `isLoading` and `error`. No fetching inside components.
- Pages load data with `loadOrError(() => getX(user.id), 'balance')` (`lib/data/load.ts`) AFTER
  `requireSession()`, and pass `data ?? []` plus `error` to the component. A failed read renders the
  component's error state instead of crashing the page; a missing database gets its own message.
- Use primitives from `components/ui` before writing new markup. Extend a primitive's variants
  rather than overriding with ad-hoc classes.
- Tokens only — see `knowledge/design-system.md`.

## Logging

```ts
import { logger } from '@/lib/logger';
const log = logger.child({ module: 'accrual' });
log.info({ period, updated: count }, 'Accrual completed');
log.error({ err }, 'Accrual failed');
```

- Structured fields first, message second. Use `err` for errors (pino serializes the stack).
- Levels: `error` (needs attention), `warn` (unexpected but handled), `info` (business events), `debug` (dev only).
- Error tracking (TASK-023, ADR-E005): `withErrorHandling`, `loadOrError` and `instrumentation.ts`
  already send unexpected errors to Sentry via `captureError`. Don't call it for expected 4xx, and
  never pass headers, cookies or user details in its context — tags are for route, method and
  source. `captureMessage` is for notable non-errors (an accrual catch-up); `checkIn` belongs to the
  accrual job only. All three never throw and do nothing without `SENTRY_DSN`.

## Testing

- Vitest. Unit-test pure logic (`lib/`), the proxy, and route handlers; Testing Library for
  component behaviour (query by role/label, not class names).
- Each acceptance criterion in `docs/dev-tasks/*.csv` maps to at least one test, named after it
  (e.g. `rejects an end date before the start date (US-01 AC2)`).
- Security ACs test the negative path (403 for non-direct-report, no double accrual, no hard delete).
- Files: `tests/**/*.test.ts(x)`. Node-only tests start with `// @vitest-environment node`.

## Lessons from Day 0 VALIDATE

These came out of the browser audit; follow them so the same issues don't come back.

- **Balance arithmetic can go negative.** Over-balance submissions are allowed (US-01 AC3), so
  `confirmed − pending` may be < 0. Clamp for display (`0 days` + an "exceeds by" note), and only
  evaluate the over-balance warning once a valid date range is chosen (`days > 0`).
- **Heading outline must not skip levels.** When a component renders an `h3` (cards, empty states)
  directly under the page `h1`, add an `sr-only` `h2` for the section.
- **Figures use `tabular-nums`, not a monospace font.** Mono spacing made `9.13` read as `9 . 13`.
- **Filter rows with date inputs need room.** Native date inputs truncate below ~150px; stack filters
  in two columns until `xl` when the sidebar is visible.
- **Selectors in tests/automation must be scoped** (`main form …`). The sidebar's Sign out form is
  hidden on mobile but still in the DOM, and an unscoped `form button[type=submit]` matches it first.
- **Sessions (ADR-LeaveTrack-E003):** read the user and role only through `getSession()` and the
  `require*` helpers — they look the `lt_session` token up in `sessions` joined to `users`. Never
  trust a role from a cookie, body or query. Session lookups check the token's shape before touching
  the database, so a request without a cookie never needs one.
- Sign-in code: answer "send me a code" the same way for every address, in words and in time (send
  with `after()`; check unknown addresses with Supabase too). Claim the attempt with `claimAttempt`
  **before** calling Supabase — a count-then-record check lets parallel requests past the limit.
  Log user IDs only — never an email, a code or a token.
- **Session helpers must touch request data before any early return.** `getSession()` calls
  `cookies()` first. If it returns early (for example when auth is disabled) without reading
  cookies/headers, `next build` treats the authenticated pages as static and bakes the build
  machine's result in. In our case that was a permanent redirect to /login. Check `next build`
  output: authenticated routes must show `ƒ` (dynamic), never `○`.
  Covered by `tests/auth-hardening.test.ts`.
