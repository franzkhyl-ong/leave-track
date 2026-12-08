# Traceability — from requirements to evidence

How every piece of LeaveTrack traces back to a reason: **BRD → PRD → epic → task → ADR → tests**.
Sources: `docs/brd/BRD-LeaveTrack-v1.0.md`, `docs/prd/PRD-LeaveTrack-v1.0.md`, the task lists in
`docs/dev-tasks/` (each row's `user_story` column names its source), the ADRs in
`docs/arch-docs/`, and the history in `knowledge/retros/`.

> **In one line:** EPIC-1 builds what the BRD and PRD ask for; EPIC-2 meets their constraints and
> non-functional requirements in production; EPIC-3 hardens the risks they name, using recognised
> standards (OWASP, WCAG) for the *how* — and its items were found by the workflow itself.

## 1. Business requirements → stories → tasks → evidence

| BRD | PRD | Built in | Decisions | Evidence (tests) |
| --- | --- | --- | --- | --- |
| **BR-01** Submit a leave request | US-01 | TASK-011; TASK-025 (the manager is emailed); TASK-049 (CTO claims, decisions and credits are emailed too) | ADR-E006 | `leave-request-form`, `leave-requests-api`, `validation-and-dates`, `db/leave-requests`, `notifications-*`, `db/notifications` |
| **BR-02** Scoped manager approval | US-03, US-04 | TASK-013, TASK-014; hardened by TASK-019, TASK-021, TASK-027–029; TASK-035 (the team calendar, the same scope in SQL); TASK-039 (the team tab adds the manager's own leave; everyone's own calendar scoped to the session); TASK-040 (HR's calendar = HR's review scope, deliberately not org-wide); TASK-041 (a request's own page: requester, manager, decider, HR — scoped in SQL, "not found" for anyone else); TASK-042 (who else on the team is off, and how long a request has waited — in the queue's own scoped query); TASK-043 (a manager's home counts what needs attention, with the cards' own rules); TASK-044 (a request's calendar file, through the request page's own scope); TASK-050 (a whole Calendar tab's approved leave as one file, each tab's own scope in SQL); TASK-046 (crediting CTO: the queues' scope, in the insert); TASK-047 (CTO claims: the queues' scope, decisions final, one credit per approval) | ADR-E001, E003, E004 | `db/team-queue`, `db/team-calendar`, `db/request-details`, `db/decisions`, `decision-api`, `proxy`, `access`, `db/app-role` (grant matrix), `db/sessions` (abuse limits, forced races), `db/rate-limits`, `client-key` |
| **BR-03** Self-service balance | US-02 | TASK-012; TASK-024 (paging) ; TASK-039 (your own leave on a calendar — owner request) | — | `db/my-leave`, e2e balance page |
| **BR-04** Auditable record, 3-year retention | US-05 | TASK-015; TASK-022 (`policy_changes`); TASK-024 (paging, no cap); TASK-036 (a cancellation is a status with its own audit row, never a delete); TASK-038 (the report's times and day filters in Philippine time); TASK-037 (the report as a CSV file — "produce compliance records on request"); TASK-041 (each request's own history from the audit log); TASK-043 (that history as a timeline); TASK-048 (HR's CTO record: credits and rejected claims, with a CSV) | ADR-E004 (non-owner role) | `db/audit`, `db/audit-export`, `csv`, `audit-export-api`, `db/cancel-request`, `no-hard-delete`, `db/schema` (delete/truncate/update guards), `db/policies` |
| **BR-05** Usable on a phone (30% have no laptop) | US-06 | TASK-016; TASK-026; TASK-044 (approved leave into the phone's own calendar app; the next-leave countdown on everyone's home); TASK-050 (a whole tab at once, from the Calendar page); TASK-032 (phone browsers' errors reach Sentry; a script budget per page); TASK-033 (tablet and desktop too, light and dark) | ADR-E005 amendment 7 | `e2e/mobile.spec.ts` (320/375 px, 40 px targets, axe), a 130-page audit per UI task, an iPhone 15 check; `e2e/browser-errors.spec.ts`, `docs/perf/TASK-032-page-weight.md` |
| **BR-06** Automatic monthly accrual | US-07 | TASK-017; TASK-022 (HR sets rates); TASK-023 (missed months, alerts); TASK-051 (a bulk rate's yearly equivalent as HR types); TASK-052 (HR previews and runs next month early — showcase only, through the same ledger) | ADR-E002, E005 | `db/accrual` (idempotency, forced race, catch-up), `accrual-api`, `db/policies` |
| **BR-07** Independent leave types | US-08 | TASK-018; TASK-045 (a third kind of type: CTO, credited, not accrued); TASK-048 (CTO spent only once earned) | — | `db/leave-requests`, `db/decisions`, `db/my-leave`, `db/accrual`, `db/schema` (`guard_balance_type`) |

## 2. Constraints, non-functional requirements and risks → tasks

| Source | What it says | Answered by | Evidence |
| --- | --- | --- | --- |
| BRD constraint | "Must be in production before the Q3 compliance audit" | EPIC-2: TASK-019 (real sign-in), TASK-021 (production) | ADR-E003, ADR-E004, `docs/runbook-production.md`, live site |
| BRD constraint / NFR | "800 concurrent staff without degradation" | TASK-024; TASK-030 (an outage degrades to a clear page, not a hang) | `docs/perf/TASK-024-load-test.md` (p95 13 ms locally, ~130–150 ms live); e2e `outage.spec.ts` |
| PRD NFR | "p95 under 500 ms for balance and request-list endpoints" | TASK-024 | the same report |
| PRD NFR | "Authenticated session; scoping enforced server-side, never client-side only" | TASK-013/014 (scope in SQL), TASK-019, TASK-027, TASK-028 | AGENTS.md rule 1, `db/team-queue`, `proxy`, grant matrix |
| BRD constraint | "3-year minimum retention on approval records" | TASK-010 (no hard deletes), TASK-021 (the app can't delete), TASK-031 (the daily prune touches only sessions, sign-in attempts and rate-limit windows) | `no-hard-delete`, `db/schema`, `db/app-role` (DELETE on exactly those three), `db/prune` (records untouched) |
| BRD risk | "A manager seeing another team's requests is a data-exposure incident" | TASK-013/014, then EPIC-3 security: TASK-027, 028, 029 | the tests above, plus OWASP reviews (TASK-028) |
| BRD risk | "If accrual logic is wrong, every employee's balance is wrong" | TASK-017 (idempotent ledger), TASK-023 (alerts, catch-up) | `db/accrual`, ADR-E002 amendments, Sentry cron monitor |
| BRD problem | "Managers report being blindsided by approvals they never saw" | TASK-013 (queue + badge), TASK-025 (email) | `db/notifications`, `mailer`, ADR-E006 |
| BRD assumptions | ~800 staff, each with one manager; leave policies configured by HR | TASK-020 (staff import), TASK-022 (policy editing) | `db/staff-import`, `db/policies` |
| ADR-E001 | Mock sign-in "must never ship past the scaffold stage" | TASK-019 | ADR-E003, `sign-in`, `auth-hardening`, `db/sessions` |
| ADR-E004 | Free tiers: Supabase pauses an idle project | TASK-023 (catch-up), TASK-030 (503s, a clear outage page, one Sentry report) | ADR-E002 amendment 6, `db-availability` (the real driver against a fake paused pooler), `proxy`, `service-unavailable`, e2e `outage.spec.ts` |

## 3. Standards applied (the *how*, where the BRD/PRD stay general)

| Standard | Where | What it decides |
| --- | --- | --- |
| **OWASP API Security Top 10 (2023)** | TASK-027 (API4: unrestricted resource consumption), TASK-028 (a route-by-route review: `docs/security/owasp-api-top10.md`), TASK-037 (OWASP CSV injection in the export, #49) | Rate limits, injection, cross-site requests, body and input limits, headers, spreadsheet formulas |
| **OWASP guidance on CSP and sessions** | TASK-029 (nonce-based CSP: `csp`, `proxy`, e2e sweep and injected-script tests), TASK-031 (session hygiene), TASK-019 (opaque sessions) | What scripts may run; how sessions are stored, ended and pruned (`db/prune`, `prune-api`, `cron-auth`) |
| **WCAG 2.2 AA** | Every UI task (AGENTS.md); TASK-016, TASK-026, TASK-033 (every page at 768/1280 px, light and dark, axe in CI: `e2e/pages.spec.ts`); TASK-034 (the brand palette: every token pair's contrast computed in `theme-tokens`, a saved theme in `e2e/theme.spec.ts`) | Contrast, focus, 40 px targets, labels; checked with axe |
| **Conventional Commits, protected `main`, CI gates** | Every task; TASK-033 (one build in CI, `docs/perf/TASK-033-ci-timing.md`) | A reviewable history: one task per PR, tests before merge |

## 4. Where each epic's work came from

| Epic | Driven by | Recorded in |
| --- | --- | --- |
| **EPIC-1** — leave requests and approvals | BR-01–BR-07 → US-01–US-08 | `epic-1-leave-request-tasks.csv`, ADR-E001/E002, ARCH |
| **EPIC-2** — production readiness | BRD constraints (Q3, 800 staff, retention), PRD NFRs, ADR-E001's "never ship mock auth", BRD assumptions | `epic-2-production-readiness-tasks.csv`, ADR-E003–E006, runbook, perf report |
| **EPIC-3** — polish and hardening | BRD risks + NFRs, OWASP and WCAG for the *how*, and the backlog the workflow built itself | `epic-3-polish-tasks.csv`, `knowledge/backlog.md` |
| **EPIC-4** — brand and demo features | The owner's requests for the presentation (not in the BRD/PRD), each bounded by BR-02, BR-04, BR-05 and WCAG; TASK-034 the company palette and a theme toggle (`knowledge/palette-proposal-epic4.md`); TASK-035 a manager's team calendar (BR-02's scope), with Philippine "today" (TASK-038 moves the rest) | `epic-4-brand-and-demo-tasks.csv`, `knowledge/design-system.md` |
| **EPIC-5** — compensatory time off (merged 2026-12-08, PR #35; TASK-049 emails) | Proposed US-11 (§5), bounded by BR-02, BR-03, BR-04, BR-07; credits earned here, hours in the timesheet; owner's rules: 3-month expiry, half-day minimum, earn before use | `epic-5-cto-tasks.csv` (TASK-045–049) |

## 5. Gaps found while building — proposed to the requirement owners

The BRD and PRD belong to the business; we don't edit them. Where building showed a need they
don't cover, the work is traced to the requirement that bounds it, and the wording below is offered
to the owners to adopt (or not).

| Gap | Found | Built as | Bounded by | Proposed wording for the PRD |
| --- | --- | --- | --- | --- |
| An employee can't withdraw a request they no longer need; the only way out was asking the manager to reject it, which records a false decision | EPIC-4 planning (2026-12-06) | TASK-036 | BR-04 (kept, audited, never deleted), BR-02 (only the requester; scope in SQL) | **US-09 — Cancel a Pending Request** (_BR-01, BR-04_). As an Employee, I want to cancel a request that hasn't been decided yet, so that my manager doesn't review leave I no longer need. AC1: Given my pending request, when I cancel it, then it becomes `cancelled`, leaves my manager's queue, and stops counting against my balance. AC2: Given an approved or rejected request, when I try to cancel it, then I'm told it's already decided and nothing changes. AC3: A cancellation is recorded in the audit log with who and when, and the request is never deleted. |
| A leave on the calendar looks clickable but isn't, and nowhere shows one request's whole story | The owner's first try (2026-12-07) | TASK-041 | BR-02 (who may see a request — scope in SQL), BR-04 (its history is the audit log), WCAG 2.5.8 | **US-10 — View a Request** (_BR-02, BR-04_). As an Employee, Manager or HR Admin, I want to open one leave request and see its dates, status, decision and history, so that I don't have to piece it together from lists. AC1: Given a request I made, manage or decided — or any request, as HR — when I open it, then I see its details and its history with who acted and when. AC2: Given any other request, when I open it, then I'm told it can't be found, as for one that doesn't exist. AC3: From the request I can do only what I'm allowed: cancel my own pending request, or go to review it. |
| Staff who work extra (overtime, rest days, holidays) earn compensatory time off, but there is no way to record it or take it in LeaveTrack | A coworker's build, after EPIC-4 (2026-12-07) | EPIC-5: TASK-045–049, merged (PRs #35, #37) | BR-07 (a separate leave type), BR-03 (balance visible), BR-02 (scoped approval), BR-04 (audited); hours stay in the timesheet — attendance and payroll are out of scope | **US-11 — Compensatory Time Off** (_BR-03, BR-07, BR-04_). As an Employee, I want CTO I have earned to be credited and usable as leave, so that I take back time I worked extra. AC1: Given extra work recorded by my manager or HR, or a claim of mine they approve, then my CTO balance shows the credit and when it expires (3 months after the day worked). AC2: Credits are at least half a day, in half-day steps. AC3: Given a CTO request larger than my unexpired credits, then it is refused — CTO must be earned first. AC4: Every credit, claim and CTO day taken is in the audit record, and none is deleted. |

## 6. How the process feeds itself

Every task runs **evaluate → plan → apply → validate**, then a code review. Anything a validation
or review finds but doesn't fix gets a permanent ID in `knowledge/backlog.md` with where it came
from (e.g. #45 "anyone can lock a colleague out of sign-in" — from TASK-019's code review). EPIC-3
turns those IDs into tasks, and each task closes them by ID. The retro
(`knowledge/retros/2026-11-24-day0-validate.md`) records, per task, the decisions, what validation
proved (including deliberately broken code that the tests caught), and what review fixed.
