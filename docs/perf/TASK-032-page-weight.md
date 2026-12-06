# Page weight — the script budget (TASK-032)

**Result: within budget.** Reporting browser errors (TASK-032, backlog #52) adds **626 bytes**
(gzipped) of script to every page, and no page grew: with the change, Turbopack happens to chunk
the app slightly smaller than before.

## The budget

The script a page loads, gzipped as sent (`encodedBodySize` of every script resource, measured in
Chromium by `tests/e2e/browser-errors.spec.ts` at 320 and 375 px): **what `main` loaded before
TASK-032, plus 2 KB**. The numbers live in `PAGE_WEIGHT_BUDGET` (`tests/e2e/config.ts`); the e2e
suite fails a page over it, so an SDK or a heavy library can't slip in unnoticed. Raising a budget
is a decision: record it here, with why. It's a coarse guard: absolute sizes from one build, so a
Next.js upgrade or a dependency bump can move them by more than our 626 bytes — re-measure `main`
then, and record the new baseline here rather than quietly raising the number.

| Page | `main` before TASK-032 | Budget | With TASK-032 |
| --- | --- | --- | --- |
| `/login` (signed out) | 152,679 B | 154,727 B | 151,018 B |
| `/dashboard` (an employee) | 157,712 B | 159,760 B | 156,050 B |

Measured on 2026-12-06: `next build` + `next start` (Next.js 16.4.6, Turbopack), gzip as served,
an empty cache. Bytes vary a little with how Turbopack splits chunks; the 2 KB headroom covers that.

## What was tried first

Next's `instrumentation-client.ts` — the documented place for client monitoring, which runs before
the page is interactive — made every page load a **new 7.5 KB chunk of Next's own framework code**
(about +5 KB in total, over budget), although our reporter in it is 626 bytes. The listeners are
now registered by a component in the root layout (`BrowserErrorReporting`), after hydration.
Errors during rendering and hydration are caught by `app/error.tsx` and `global-error.tsx`, which
report them themselves, so little is lost: only an error thrown by a script before React starts.

## For comparison

Sentry's browser SDK (`@sentry/nextjs` or `@sentry/browser`) adds roughly 25 KB or more, gzipped,
to every page, plus a public DSN and a CSP `connect-src` entry for Sentry's host (ADR-E005
amendment, TASK-032).
