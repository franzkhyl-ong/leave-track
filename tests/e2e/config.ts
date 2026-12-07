/** Shared by playwright.config.ts and the global setup. */
export const E2E_DATABASE = 'leavetrack_e2e';
export const E2E_PORT = 3100;
export const E2E_BASE_URL = `http://localhost:${E2E_PORT}`;

/** The seeded user the e2e suite signs in as, per role (supabase/seed.sql). */
export const E2E_SIGN_IN = {
  employee: 'maya.santos@example.com',
  manager: 'daniel.okafor@example.com',
  hr_admin: 'priya.raman@example.com',
} as const;

/**
 * A second server from the same build whose database can't be reached (TASK-030): its
 * DATABASE_URL points at a port nothing listens on. tests/e2e/outage.spec.ts uses it.
 */
export const E2E_OUTAGE_PORT = 3101;
export const E2E_OUTAGE_URL = `http://localhost:${E2E_OUTAGE_PORT}`;

/**
 * Script bytes a page may load, gzipped as sent (TASK-032 AC2): what main loaded before browser
 * error reporting (docs/perf/TASK-032-page-weight.md), plus 2 KB for it. Raising a budget is a
 * decision — record why in that file.
 */
export const PAGE_WEIGHT_BUDGET = {
  '/login': 152_679 + 2048,
  '/dashboard': 157_712 + 2048,
  // TASK-035: a Server Component page with no script of its own — held to the dashboard's budget.
  '/calendar': 157_712 + 2048,
  // TASK-041: a request's page — Server Component, plus TASK-036's cancel button and dialog.
  '/requests/[id]': 157_712 + 2048,
} as const;
