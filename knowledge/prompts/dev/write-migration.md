# Prompt — Write a migration

```
Add a migration for <TASK-ID>: <what changes>.

Context to load first:
- supabase/migrations/ (all existing files, in order)
- docs/arch-docs/ARCH-LeaveTrack-v1.0.md § Data Model
- AGENTS.md § Non-negotiable rules (soft delete, append-only audit, RLS)

Requirements:
- Create with `npx supabase migration new <snake_case_name>`; forward-only — never edit an applied file.
- Name every constraint and index explicitly.
- Index every FK used in a filter or join; partial indexes for `where not is_deleted` access paths.
- New tables: enable RLS with no policies unless an ADR says otherwise.
- New tables holding decision/audit data: add the forbid_hard_delete trigger (and forbid UPDATE if append-only).
- Use numeric for day quantities, timestamptz for instants, date for calendar days.
- Update lib/types/domain.ts and, while mocks exist, supabase/seed.sql + lib/mock/fixtures.ts together.

Verify:
- Extend tests/db/schema.db.test.ts for every new table, column, FK, index or guard, and run
  `npm run db:test:up && TEST_DATABASE_URL=… npm run test:db` (fresh DB, all migrations, seed twice).
- If fixtures changed, `npm run db:seed:generate` so seed.sql stays in sync.
- Deviations from the arch doc are called out in the migration header and in the PR.
```
