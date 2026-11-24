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
   Writes + audit rows in one `sql.begin` transaction.
5. **Route / server action** — wrap in `withErrorHandling`; session → validate → scoped query → respond
   with `ok()` / throw `AppError`.
6. **Tests first for the ACs** — one test per AC, named with the AC ID; include the negative path.
7. **Wire the UI** — replace the `lib/mock` selector call in the page with the real data function;
   pass the handler prop (`onSubmit` / `onApprove` / `onReject`). Components should not change shape.
   7b. **Prove the tests can fail** — for each security/integrity guard, temporarily break it
   (drop the trigger, flip the default, remove the FK, disable RLS) and confirm the _specific_ AC test
   fails, then restore the file byte-identical. A mutation that breaks the whole migration (every test
   errors in `beforeAll`) proves nothing — break only the one guard. TASK-010 did this for all 6 DB
   guards plus the no-hard-delete scan and seed-sync check.
8. **Validate** — `npm run lint && npm run typecheck && npm test && npm run build`; check the page at
   320 / 768 / 1024 / 1440px; keyboard-only pass.
9. **Commit** — `feat(TASK-0xx): …` (Conventional Commits). PR references the task ID and lists ACs → tests.

## Definition of done

- [ ] Every AC has a passing test
- [ ] Security-relevant negatives tested (403 / no double-apply / no hard delete)
- [ ] Error responses use the standard envelope
- [ ] No `console.*`; meaningful `logger` events for business actions
- [ ] UI states: loading, empty, error, success all reachable
- [ ] Responsive + keyboard + contrast checked
- [ ] Mock selector removed from the page you wired (keep fixtures while other pages use them)
