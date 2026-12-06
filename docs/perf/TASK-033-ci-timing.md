# CI timing — one build, a wider e2e suite (TASK-033)

**Target (AC3): CI no slower than before** — the whole run is as long as its slowest job, the e2e
job, so that job must not grow, although it now checks 64 more page views (backlog #4).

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

CI (the TASK-033 PR's runs): recorded here once they have run.
