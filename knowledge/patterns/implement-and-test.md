# Pattern — Implement and Test (one dev task, end to end)

Use for every task in `docs/dev-tasks/*.csv`. Follows the E→P→A→V cycle (`/evaluate`, `/plan`,
`/apply`, `/validate`).

## Chain

1. **Read the task row** — `description`, `acceptance_criteria` (semicolon-separated), `dependencies`.
   Confirm dependencies are merged.
2. **Schema** — does the task need a column/table/index the migration lacks? Add a new migration
   (never edit `20261124000000_init.sql`). Update `lib/types/domain.ts` to match.
3. **Validation** — define or extend a zod schema in `lib/validation/`. Share it between the route and the form.
4. **Data access** — write the SQL with scope filters (`manager_id`, `not is_deleted`) **in the query**.
   Writes + audit rows in one `sql.begin` transaction. Put it in `lib/data/<entity>.ts` with an optional
   `sql` argument (defaults to `getDb()`) so `tests/db/` can pass a throwaway database. A
   "check, then insert" rule (overlap, duplicate) locks a row first (`… for no key update`) in the same transaction.
5. **Route / server action** — wrap in `withErrorHandling`; `requireApiSession()` → validate → data
   function → respond with `ok()` / throw `AppError`. The acting user's ID comes from the session only.
6. **Tests first for the ACs** — one test per AC, named with the AC ID; include the negative path.
7. **Wire the UI** — replace the `lib/mock` selector call in the page with the real data function;
   pass the handler prop (`onSubmit` / `onApprove` / `onReject`). Components should not change shape.
   7b. **Prove the tests can fail** — for each security/integrity guard, temporarily break it
   (drop the trigger, flip the default, remove the FK, disable RLS) and confirm the _specific_ AC test
   fails, then restore the file byte-identical. A mutation that breaks the whole migration (every test
   errors in `beforeAll`) proves nothing — break only the one guard. TASK-010 did this for all 6 DB
   guards plus the no-hard-delete scan and seed-sync check. A concurrency guard (row lock) needs a
   _deterministic_ race: hold the lock from a second connection with an uncommitted conflicting row,
   start the call, then commit — two "parallel" calls usually run one after the other and prove
   nothing (TASK-011's first version passed with the lock removed).
   A `BEFORE UPDATE` trigger runs before CHECK constraints: skip its checks when the fields it reads are
   still null, or it masks the constraint's own error (TASK-014's `guard_decision`). jsdom has no
   `HTMLDialogElement.showModal`; stub it in the test file that opens a dialog.
8. **Validate** — `npm run lint && npm run typecheck && npm test && npm run build`; check the page at
   320 / 768 / 1024 / 1440px; keyboard-only pass. Also check the no-database state of every page you
   moved to real data. Two local servers on different ports share `localhost` cookies, so run browser
   audits against them one at a time. Audits that submit forms leave rows behind; rebuild the local
   dev database from the seed afterwards. When an action removes the element that has focus (a decided
   card leaving the queue), check where focus lands: move it to the status notice (`tabIndex={-1}`),
   never leave it on `<body>` (TASK-014). In the CDP driver, wrap `Runtime.evaluate` conditions in
   `!!(…)` — returning a DOM node fails with "Object reference chain is too long". To check text in
   server HTML with `curl | grep`, strip React's `<!-- -->` separators first (`sed 's/<!-- -->//g'`).
   States the seed can't reach (a capped list) can be staged by inserting rows into the dev database
   (`audit_log` allows inserts), auditing, then reseeding (TASK-015).
   8b. **Mobile e2e (Playwright, TASK-016)** — `npm run test:e2e` builds the app, serves it on port
   3100, and rebuilds the `leavetrack_e2e` database in its global setup; sign in by adding the
   `lt_session` cookie the global setup minted for that role (real sessions, TASK-019). Wait for the page's `main h1` before measuring:
   pages stream in behind `loading.tsx`, and at the `load` event the real content can still be hidden
   (0×0) — size and scroll checks then pass without looking at anything. Make "every X is ≥ N"
   checks also assert they measured something. Closed overlays (the nav drawer `<dialog>`) are
   skipped as not rendered, so open each one and measure again — the drawer's Sign out was 32px and
   only showed up that way. A native `<dialog>` has no `role` attribute: find it with
   `dialog[open]`, not `[role="dialog"]`. Mutation runs: use `CI=1` (no server reuse) and clear
   `.next/cache` between runs, or a stale build answers.
   8c. **Race tests must really overlap.** `Promise.all([job(), job()])` usually runs them one after
   the other — a "check, then insert" bug passed that way in TASK-017. Hold a lock from a third
   connection (a row lock, or `lock table … in share row exclusive mode` to block writes but not
   reads), start both contenders, poll `pg_stat_activity` until both show `wait_event_type = 'Lock'`,
   then release. Prove it with the mutation the lock exists to stop.
   8d. **Mutate with the backstop on and off.** When a database trigger backs up an application rule
   (`guard_decision`, `guard_balance_type`), the trigger alone makes most app-level mutations fail —
   which proves the trigger, not the tests. Run each app-level mutation a second time with the
   trigger removed, so the tests of the rule itself are proven too (TASK-018).
   8e. **Run tool config, don't just write it.** A config file for a CLI (Supabase's `config.toml`,
   a workflow, a cron schedule) can't be trusted until that exact version loads it. TASK-019's
   `[inbucket]` section passed review but Supabase CLI 3.3.0 rejects it (`local_smtp` now). Check keys
   against `npx <tool>@<pinned> init` in a scratch directory, then start it once.
   8f. **Count every control, and report every error.** The e2e touch-target check now includes
   `summary` (a `<details>` toggle was 20px and slipped past `a, button, input, select, textarea`).
   And a validator that stops at the first kind of problem makes users fix a file one upload at a
   time: collect row and file errors together (TASK-020's first preview showed 1 of 6 problems).
   8g. **Prove database-role changes on the provider's own image.** In Supabase, `postgres` is not a
   superuser, unlike the plain `postgres:17` used by `test:db` — so a role/grant migration is only
   trusted after `supabase db reset` applies it locally and the role connects **through Supavisor**
   with its `role.tenant` username (TASK-021). Roles are server-wide: create them race-safely, and
   restore any attribute a mutation test flips.
   8h. **Measure after animations, and size the real control.** axe run while a dialog fades in
   reads semi-transparent text as a contrast failure — wait for `el.getAnimations({ subtree: true })`
   to finish first (catch `finished`: a re-render cancels the animation and rejects it). And a 40px `<label>` around a 16px checkbox still fails the touch-target check:
   make the input itself 40px (`appearance-none`) and draw the visible box beside it (TASK-022).
   8i. **Check observability against the production build, with a fake endpoint.** Unit tests with
   a fetch spy passed, but `next build` + `next start` pointed at a local stand-in for Sentry showed
   three things they couldn't: the build shortens class names (a postgres.js error arrived as type
   `r4`), Next calls `onRequestError` twice for one render failure (same digest), and the proxy's
   own 503 path never reported. Break a grant (`revoke select … from leavetrack_app`, then grant it
   back) to drive each error path for real, and read what the endpoint received (TASK-023).
   8j. **Test paging across ties, one row a page.** A keyset walk with `limit: 1` over rows that share
   a timestamp (and some a microsecond apart) found what a walk over distinct times couldn't:
   postgres.js sends a `$1::timestamptz` parameter through a JS `Date`, so a microsecond cursor
   arrived rounded to milliseconds and three rows were skipped. Compare cursors as `::text::…`
   and keep that test (TASK-024).
   8k. **Send real mail to a real (local) SMTP server before calling email done.** A fake transport
   accepted everything; Supabase's Mailpit refused every message (SMTP 553) because the default
   From was built from a login that wasn't an address. Expose Mailpit's SMTP (`smtp_port` under
   `[local_smtp]`), run the production build against it, act through the real API, and read the
   inbox (`/api/v1/messages`): recipients, subjects, escaping — and point SMTP at an unroutable host
   to prove a hanging server doesn't hold the response (TASK-025).
   8l. **Test a limit as two people, not one.** A per-email limit passes every "N attempts, then
   blocked" test and still lets a stranger lock the owner out (#45). Give the attacker and the owner
   different clients and assert the owner still gets through; then race claims that share only the
   _client_ (different addresses), so the second lock is proven too. Live, simulate networks with
   `x-forwarded-for` per browser context and read the real code from Mailpit (TASK-027).
   8m. **A strict CSP is proven in a browser, not in headers.** Header tests show the policy is
   sent; only a real page shows what it blocks. Sweep every page (each role, signed out, not-found)
   at each width and theme, fail on any `securitypolicyviolation` (recorded by an init script, which
   runs outside the page's CSP) and check React hydrated. Prove the negative by rewriting the
   server's real HTML with `page.route` to add a script with no nonce. Watch for pages built ahead
   of time (they can't carry a nonce — check the build's ○ routes) and for libraries that probe
   `eval` (zod 4: `z.config({ jitless: true })` in the browser) (TASK-029).
   8n. **Reproduce a production failure from its real error, not a guess.** Capture what the
   failing dependency actually returned (a paused Supabase answered `XX000` "tenant/user … not
   found", not a refused connection — and `XX000` alone also means "internal error", so match it
   only with its message). Then fake that exact reply: a few lines of `node:net` speaking the wire
   protocol, so the real client library throws the real error object. Prove both sides — the
   outage is recognised, and a near miss (a wrong password, another `XX000`) still fails loudly —
   and run the production build against the fake to see pages, status codes and error reports
   together (TASK-030).
   8o. **Pin deployment config in a test, and check every free tier's limits at plan time.** A
   setting only the platform reads (`vercel.json` crons) is untested by default: deleting the prune
   cron broke nothing in CI. Read the file in a test and check it against the code that depends on
   it — each cron is a listed, public, origin-exempt route; the Sentry monitor expects the run when
   Vercel sends it. And when a plan adds a second of anything on a free tier (a cron, a monitor, a
   project), check that service's limit before `/apply`: Vercel allowed the second cron, Sentry
   Free didn't allow the second monitor (TASK-031).
   8p. **Measure a size budget before writing the code, in the real browser.** Record what `main`
   loads (gzipped script bytes from `performance.getEntriesByType('resource')`, a production
   build), set the budget as that plus the allowance, and enforce it in e2e. The documented hook
   isn't always the cheap one: `instrumentation-client.ts` pulled 7.5 KB of framework code onto
   every page for a 626-byte reporter; a root-layout component cost nothing extra. And a public
   endpoint that feeds a shared quota gets its **own** share of it, or anyone can crowd out the
   reports that matter (TASK-032). In Playwright, a `sendBeacon` body is only visible on an
   intercepted request (`page.route`), not on the request event.
   8q. **An accessibility sweep checks settled pages.** axe reads computed colours, so a dialog
   fading in (150 ms) showed "contrast 3.99" on one run and passed on the next. Wait for the
   element's animations (`element.getAnimations({ subtree: true })` → `finished`) before scanning,
   and add a guard that the condition under test is real (the page's computed `color-scheme` is the
   emulated one) — a sweep that passes first time is a reason to check it can fail (TASK-033).
   8r. **A user preference the first paint depends on is a cookie the server renders, not a script.**
   Read it in the root layout into an attribute (`<html data-theme>`) and change it with a Server
   Action — Next re-renders the layouts in the same round trip — so there is no flash and nothing
   for the CSP to allow. When CSS has to repeat itself (a theme for "dark" and again for "system"
   on a dark device, because `light-dark()` needs newer phones), a test keeps the copies equal.
   Design rules axe can't see while a pair happens to pass ("never white text on the logo blue")
   get a source scan, and token contrast gets computed in a unit test, so a colour change fails
   without a browser. In jsdom, React 19 renders a component's `<html>` attributes onto
   `document.documentElement` — assert there, after clearing it (TASK-034).
   8s. **Ask what a passing test would have done if the code were wrong.** `canAccess('/calendar?month=…')`
   passed — because no rule matched it, and unlisted paths are open to every role; the proxy
   only ever passes a pathname. A grid that would need type colours in a 100 px cell to meet "never
   colour alone" is better leaving the type out and naming it in a list beside it. And a test that
   depends on "this month" depends on the day CI runs: pinning a seeded month only moves the failure
   a year on (the page accepts ±12 months) — create the data for the current month in the e2e
   global setup instead (TASK-035 code review).
   8t. **A new enum value has more homes than the enum.** Postgres can't use a value added by
   `ALTER TYPE … ADD VALUE` in the same transaction, and a migration file is one transaction — add
   it in its own migration. Then grep the migrations for hand-written lists of the old values (a
   `check (action in (…))` on a text column was one) and the code for lists built from the enum
   (a tab per status) — the compiler only catches the `Record<Enum, …>` maps. And look at a reused
   component where it is placed: a dialog opened inside a right-aligned cell inherited
   `text-align` (TASK-036).
   8u. **Time-zone code is tested at the boundary instant, with the clock passed in.** Pick the
   moments where the zones disagree (23:59:59 and 00:00 in Manila are 15:59:59 and 16:00 UTC; 01:00
   on the 1st is still the previous month in UTC) and assert both sides. An e2e test that computes
   "today" can only catch a UTC-vs-Manila mistake between midnight and 08:00 Manila, so it passes on
   almost every CI run either way — put the logic in a function that takes the date (a Next page
   file can't export one) and unit-test it there. Keep what must not move — calendar dates, cursors,
   the accrual month — under tests that would fail if it did (TASK-038).
   8v. **A file download is a streamed GET that says no before its first byte.** Check the session,
   the role, the rate limit and the filters first, so every refusal is still the normal JSON
   envelope; once the header row is out, a failure can only abort the download (log it, report
   it, `controller.error`) — never close it as if it were complete. Read the same SELECT as the
   screen in keyset batches (skip the window count, or a big export turns quadratic), and link to
   it with a plain `<a download>`: `next/link` would prefetch the API or route to it as a page.
   Defuse formula cells (= + - @ tab CR) and prove it on a real download with a strict parser
   (TASK-037).
   8w. **A "who may see it" read is one query with the scope as an OR, and every OR branch gets its
   own test and its own mutation.** Unknown, not allowed and deleted return the same `null`, so the
   page shows one "not found". A flag built from nullable comparisons (`manager_id = me` when there
   is no manager) is null, not false: `coalesce(…, false)`, with a test on the null case (TASK-041).
   8x. **A user's first click is a test no suite writes.** The suites prove the design (links exist,
   40px, named); only a person shows whether the design matches what they try. End `/validate` with
   a short "Try it yourself" checklist on the live site (TASK-041). The touch-target guard's "no
   controls measured" failure is worth reading too: it found a page with no way onward.
   8y. **Escaping is tested with raw strings, never the same literal as the code.** `'\;'` in
   JavaScript is just `;`; a test written with the same literal agrees with the bug (TASK-044's
   review). State expected output with `String.raw` or as bytes, and mutate every escaped
   character, not just one.
   8z. **A refactor that must not change output is compared against the old code itself.** When
   shared code is split for a new caller (TASK-050's `ics.ts`), `git show HEAD:<file>` into a temporary
   module and assert old and new give identical bytes on awkward inputs (half days, escaped
   characters, a folded line), then delete it. The existing tests only check what they thought of.
   8aa. **A "never X" assertion needs an X in the data.** `expect(row.type).not.toBe('Unpaid')` passes
   vacuously when no Unpaid policy exists (TASK-052: the mutation letting Unpaid accrue slipped
   through). Seed the case the guard excludes, and assert it is absent by key, not by scanning rows.
9. **Commit** — `feat(TASK-0xx): …` (Conventional Commits). PR references the task ID and lists ACs → tests.
   When unrelated work shares the tree, stage only its hunks (`git hash-object -w` + `git update-index
--cacheinfo` for partial files — no interactive `add -p` here), then prove the staged snapshot stands
   alone: `git checkout-index -a --prefix=<tmp>/`, `cp -cR node_modules <tmp>/` (Turbopack rejects a
   symlinked `node_modules`), and run every gate there before committing.

## Definition of done

- [ ] Every AC has a passing test
- [ ] Security-relevant negatives tested (403 / no double-apply / no hard delete)
- [ ] Error responses use the standard envelope
- [ ] No `console.*`; meaningful `logger` events for business actions
- [ ] UI states: loading, empty, error, success all reachable
- [ ] Responsive + keyboard + contrast checked
- [ ] Mock selector removed from the page you wired (keep fixtures while other pages use them)
