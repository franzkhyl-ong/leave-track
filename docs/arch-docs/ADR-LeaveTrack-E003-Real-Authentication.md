# ADR-LeaveTrack-E003 — Real Authentication

**Status:** Accepted (2026-11-28, TASK-019). Supersedes the sign-in part of ADR-LeaveTrack-E001; the
route-guard shape E001 chose stays.

## Context

Day 0 shipped a mock sign-in (any email, pick a role; ADR-E001) so role-gating could be built before
a provider existed. LeaveTrack can't go live with it. The BRD sets the constraints: about 800 staff,
roughly 30% of them phone-only (no company laptop), and decision records that must be attributable.
The app already routes every page and API through `proxy.ts`, `getSession()`, `requireSession()`,
`requireRole()` and `requireApiSession()`; those must keep working unchanged for their callers.

## Decision

1. **Email one-time code through Supabase Auth.** Staff type their email, receive a 6-digit code
   (10 minutes), and enter it. No passwords; works on any phone. Supabase only sends and verifies the
   code, server-side (`lib/auth/supabase.ts`); its own tokens are discarded and there is no browser
   Supabase client, so the CSP is unchanged.
2. **An opaque database session.** A random 32-byte token goes in an httpOnly cookie (`lt_session`,
   SameSite=Lax, Secure in production, 8 hours); only its SHA-256 is stored in `sessions`. Every
   request — in `proxy.ts` (Node.js runtime) and in `getSession()` — looks the token up joined to
   `users`, so **the role always comes from `users`** (closes backlog #33). Sign-out revokes the row
   server-side.
3. **Accounts match on `users.email`** (lower-case, unique). A code is only sent for an existing user,
   and a session only created for one; the page always says "If that email is registered, we've sent
   a code", so it never reveals who has an account.
4. **Tests and local development:** tests create real sessions directly in a test database
   (`tests/support/sessions.ts`); the code flow is tested with Supabase mocked. Local development runs
   `supabase start`, whose Mailpit inbox shows the codes.
5. **The mock is removed** in every environment: no role picker, no `mock-role` cookie,
   `ENABLE_MOCK_AUTH` and the demo banner are gone.
6. **Attempt limits:** at most 3 code requests and 5 wrong codes per email per 15 minutes, counted in
   `sign_in_attempts`; Supabase's own limits stay on. Each attempt is claimed atomically (a per-email
   advisory lock) before Supabase is called, so parallel requests can't get past the limit. A
   registered and an unknown address take the same time to answer: the code is sent after the
   response (`after()`), and a code for an unknown address is still checked with Supabase.

## Options considered

- **Sign-in:** Microsoft/Google SSO (only if every staff member, phone-only staff included, has a
  company account) or both SSO and codes (more to build and test). Rejected for now; SSO can be added
  later without changing the session model.
- **Session:** a signed stateless cookie (no lookup, but sign-out can't revoke a stolen cookie and the
  role can be 8 hours stale), or Supabase's own session cookies via `@supabase/ssr` with the role as a
  custom claim (more moving parts in the proxy, and the role is a second copy again). Rejected.

## Consequences

- One indexed lookup per request (in the proxy, and again in the page or route). Acceptable at 800
  staff; revisit with TASK-024's load test.
- **Production needs custom SMTP** in Supabase: its built-in sender allows only a few emails an hour.
- **Supabase's per-IP limits count our server's IP**, because the calls are server-side: the code
  send and verify limits must be raised for the whole organisation. Both are TASK-021 configuration.
- `sessions` and `sign_in_attempts` grow without bound until pruned (backlog). Neither is a decision
  record, so the BR-04 retention rule doesn't apply to them.
- A leaver's sessions must be revoked when TASK-020 deactivates them.

## Amendment — abuse limits (2026-12-06, TASK-027)

The original limits were per email only, so anyone could use up a colleague's attempts — 5 wrong
codes blocked their real code for 15 minutes (backlog #45). Since TASK-027, `claimAttempt` counts
three layers per 15 minutes (`SIGN_IN_LIMITS` in `lib/data/sessions.ts`), claimed atomically under
two advisory locks (address, then client):

| Layer | Code requests | Wrong codes | Why |
| --- | ---: | ---: | --- |
| This address from this client | 3 | 5 | As before, but a stranger's attempts no longer count against you |
| This client, all addresses | 20 | 30 | Stops one machine spraying many colleagues; sized for an office behind one address |
| This address, all clients | 30 | 100 | A ceiling: guessing a 6-digit code stays hopeless (100 tries against a million codes) |

- **A client** is an HMAC-SHA-256 of its network address (the first `x-forwarded-for` entry, which
  Vercel sets; IPv6 grouped by /64; `::ffff:` IPv4 as IPv4), keyed with `CLIENT_KEY_SECRET`
  (`lib/client-key.ts`) — in production, `CRON_SECRET` if that is missing, never the repository's
  development key. A production request with no usable address gets a key of its own, so there is
  no shared bucket to exhaust. No IP address is stored or logged.
- **The ceiling is a trade-off, stated plainly:** an attacker can still lock one address out by
  reaching its ceiling from many networks — 10 networks (3 code requests each) to stop new codes,
  20 networks (5 wrong codes each) to stop codes being entered — for 15 minutes at a time. Raising
  it further makes guessing easier; a code sent before the lock still works. (Code review: the
  first ceilings, 10 and 20, needed only about 4 networks.)
- **What people see:** your own repeated requests (`pair`) answer exactly like an ordinary one
  ("If that email is registered…" / "Too many wrong codes"). The network and address limits say
  so — "Too many sign-in attempts from this network", "Too many code requests for this address" —
  identically for every address, registered or not, so nothing about accounts leaks. Entering a
  code is never blocked by the send limits.
- **Alerts:** every limit hit is a Sentry warning by layer, never with an address or a network.
- **Not chosen:** a CAPTCHA (a third party, and worse for phone-only staff).
- **API writes** are limited per user too: 20 submissions an hour, 120 decisions per 10 minutes
  (`lib/data/rate-limits.ts`, one atomic upsert per request) → `429 RATE_LIMITED` with `Retry-After`.
