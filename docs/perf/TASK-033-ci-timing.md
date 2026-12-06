# CI timing — one build, a wider e2e suite (TASK-033)

**Result: AC3 not met — an accepted trade-off.** The target was "CI no slower than before"; the
first CI run with TASK-033 took **146 s, about 20 s more** than recent runs, because the e2e job
now checks 64 more page views (backlog #4). The owner chose the coverage over the 20 s (see the
end). The whole run is as long as its slowest job, the e2e job.

## Before (main, the last 4 runs before TASK-033, from GitHub's API)

| Job | Duration | Of which |
| --- | --- | --- |
| Lint · Typecheck · Test · Build | 41–68 s | `npm run build` 10–14 s — the second build (#36) |
| Mobile end-to-end (Playwright) — the critical path | 101–138 s | npm ci 7–13 s; install Chromium 17–25 s; build + 66 tests 53–82 s |
| Database migrations & schema | 43–48 s | |

## What changed

- **One build** (#36): the quality job no longer runs `next build`; the e2e job's build (Playwright's
  `webServer`) is the only one, and still gates migrations. Off the critical path, so it saves
  runner time (~13 s), not wall time.
- **Chromium's headless shell** instead of the full browser (`--only-shell`): a smaller download
  in the e2e job, on the critical path. Not cached: Playwright advises a cache restore takes about
  as long as the download.
- **The page sweep runs 4 at a time** (GitHub's runners have 4 CPUs): it only reads pages, so it
  runs first, in parallel, before the phone tests change any data one at a time.

## After

Locally (Apple M5, production build): the whole e2e run, build included, went from **40 s for 66
tests** to **52 s for 130 tests** — the 64 new page views cost about 12 s.

CI, the TASK-033 PR (run 47657456058), against the two PR runs before it:

| | TASK-031 PR | TASK-032 PR | **TASK-033 PR** |
| --- | --- | --- | --- |
| Whole run (= the e2e job) | 101 s | 129 s | **146 s** |
| e2e: install Chromium | 17 s | 19 s | 16 s (headless shell) |
| e2e: build + tests | 53 s (66 tests) | 81 s (66 tests) | 100 s (130 tests) |
| Quality job | 41 s (with a build) | 68 s (with a build) | 51 s (no build) |

- The two savings worked but are small: the headless shell saves 3–12 s; the dropped build saved
  runner time, not wall time — it ran beside the e2e job, never before it.
- The 64 page views cost about 20–45 s on GitHub's 4-CPU runner (12 s on the M5 locally).
- One CI run, so the numbers are a little noisy; the direction isn't.

## The decision

AC3 is kept as written and marked **not met**. Its wording was right; the plan was wrong to expect
the savings to cover the new tests — the evaluate step had already measured that the duplicate
build was off the critical path. The owner chose coverage: every page as each role sees it, at
tablet and desktop widths, light and dark, on every PR, for about 20 s. CI speed is our own guard;
the BRD and PRD set speed targets for the app (TASK-024), not for CI.

The way back, if CI time ever matters more: run the page sweep as its own job beside the phone
tests. That likely gets under 2 minutes, but builds the app twice again — backlog #63.
