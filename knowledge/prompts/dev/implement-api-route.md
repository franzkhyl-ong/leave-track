# Prompt — Implement an API route

```
Implement <METHOD> <ROUTE> for <TASK-ID> (<user story>).

Context to load first:
- AGENTS.md (non-negotiable rules, error format)
- knowledge/rules/coding-standards.md § API route handlers, § Scoped queries
- docs/arch-docs/ARCH-LeaveTrack-v1.0.md § API Design, § Security
- The task row in docs/dev-tasks/epic-1-leave-request-tasks.csv

Requirements:
- File: app/api/<path>/route.ts, handler wrapped in withErrorHandling().
- Session via getSession(); 401 UNAUTHORIZED when absent.
- Validate input with zod (extend lib/validation/ if needed).
- Authorization/scoping in the SQL WHERE clause (manager_id, not is_deleted) — never in JS.
- Writes and the matching audit_log row in one sql.begin() transaction.
- Respond with ok(data, { status }) or throw AppError(code, safeMessage).
- Log business events with logger.child({ module: '<area>' }).

Tests (tests/<area>.test.ts, // @vitest-environment node):
- One test per acceptance criterion, named with its AC ID.
- Negative paths: unauthenticated 401, wrong role / non-direct-report 403, invalid input 400.

Do not: add CORS headers, use console.*, hard-delete rows, or change component props.
```
