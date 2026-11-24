# Retro — Day 0 scaffold VALIDATE (2026-11-24)

## Fixed during VALIDATE

| Class   | Issue                                                                             | Fix                                                      |
| ------- | --------------------------------------------------------------------------------- | -------------------------------------------------------- |
| FIX NOW | Over-balance warning shown on an empty request form when pending > balance        | Gate on `days > 0`; regression test added                |
| FIX NOW | "Available to request" showed a negative balance (`-1 day`)                       | Clamp to 0 with an "exceeds by" note                     |
| FIX NOW | Heading level skips (h1 → h3) on /balance, /approvals, /requests (filtered empty) | `sr-only` h2 section headings                            |
| FIX NOW | Audit date filters truncated at 1024px (sidebar + 4-column grid)                  | Two-column filter grid until `xl`                        |
| FIX NOW | Mono figures read poorly (`9 . 13`, double-spaced `4  days`)                      | Geist Sans + `tabular-nums`; Geist Mono no longer loaded |
| FIX NOW | CI used `supabase/setup-cli` `version: latest`                                    | Pinned to 3.3.0                                          |
| FIX NOW | No proof that every collection renders loading/empty/error                        | `tests/component-states.test.tsx` (15 cases)             |

## Backlog

1. **ESLint 10 peer warnings.** `eslint-config-next@16.4.6` bundles `eslint-plugin-import`, `jsx-a11y` and
   `react`, which declare `eslint ≤ 9` peers. `npm ci` prints `ERESOLVE overriding peer dependency`, but lint
   runs clean. Drop the override once eslint-config-next ships ESLint-10 peers; fallback is pinning `eslint@9.39.5`
   (marked deprecated).
2. **Nonce-based CSP.** `script-src` still allows `'unsafe-inline'` for Next's bootstrap scripts. Move to
   per-request nonces in `proxy.ts` (all pages are dynamic already).
3. **Date input locale.** Native date pickers follow the browser locale (e.g. `mm/dd/yyyy`), while the app
   formats dates en-GB. Decide a locale strategy before launch.
4. **Automated UI regression.** The Day 0 audit ran via an ad-hoc Chrome DevTools script: 120 page loads,
   5 widths, light and dark, contrast, overflow, headings. Add Playwright + axe-core as a CI job so this
   doesn't regress.
5. **BottomNav centering.** The raised "New" tab is centered only for managers (5 tabs); employee and HR have
   4 tabs, so it sits off-center. Cosmetic.
6. **Time-relative mock data.** "Out this week" and "Decided this month" use the real clock against fixed
   fixtures, so they will go empty as time passes. Retires when Day 1 wires real data.
7. **Architecture sign-off.** ADR-LeaveTrack-E002 (Proposed) and migration additions A1–A5 need architect review.
8. **Working-day rule.** `countWeekdays` excludes weekends only (public holidays are out of scope). TASK-011
   should confirm the counting rule, including half-days.
9. **Supabase CLI 3.3.0 vs `supabase/config.toml`.** The migration was verified on Postgres 17 directly, but
   `supabase start` with this config hasn't been run. Verify on first Day 1 DB task.
10. **graphify-out/.** Decide whether the generated graph is committed (its cache is gitignored).

## Update — TASK-010 (2026-11-24)

- The "migration verified only by a manual run" risk is **resolved**: `npm run test:db` (CI job
  `db-test`) applies all migrations to a fresh Postgres 17 database and asserts the TASK-010 ACs.
- The seed generator moved out of a scratch script into `tests/support/seed-sql.ts`;
  `tests/seed-sync.test.ts` fails on drift.
- `accrual_runs` removed from the initial migration; it ships with TASK-017 after ADR-E002 acceptance.
- Backlog item 9 (`supabase start` with CLI 3.3.0 config) remains open.

## Backlog — TASK-010 VALIDATE (2026-11-24)

11. **CI `db-test` job not yet run on GitHub.** There's no remote or commit yet. It was verified locally
    against the same `postgres:17-alpine` image, and the YAML parses with `needs: [quality, db-test]` on
    `db-push`. Confirm on the first push.
12. **`db:seed:generate` uses POSIX env syntax** (`UPDATE_SEED=1 …`), so it won't run in Windows `cmd`.
    Fine for macOS/Linux/CI; switch to `cross-env` or a node script if Windows contributors join.
