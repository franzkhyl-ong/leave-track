import { defineConfig, devices } from '@playwright/test';
import { appRoleUrl, TEST_APP_ROLE_PASSWORD } from './tests/support/test-db';
import {
  E2E_BASE_URL,
  E2E_DATABASE,
  E2E_OUTAGE_PORT,
  E2E_OUTAGE_URL,
  E2E_PORT,
} from './tests/e2e/config';

/**
 * End-to-end checks: phones (TASK-016, US-06 / BR-05), and every page at tablet and desktop widths
 * in light and dark (TASK-033). Needs TEST_DATABASE_URL (any Postgres 17
 * server — see README); the global setup rebuilds the `leavetrack_e2e` database from the seed.
 * The app runs as a production build. Tests sign in with real sessions the global setup creates
 * (ADR-LeaveTrack-E003); the Supabase settings below only let /login render its form — no code is
 * ever requested. A second server from the same build has no reachable database (TASK-030).
 */

const SUPABASE_PLACEHOLDERS = {
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_ANON_KEY: 'e2e-placeholder-anon-key',
};
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.ts',
  globalSetup: './tests/e2e/global-setup.ts',
  fullyParallel: false,
  // The read-only page sweep runs 4 at a time; the phone projects, which change data, one at a time
  // and one after the other (each project's own `workers`, and `dependencies`) — TASK-033.
  // The cost of `dependencies`: a project that fails skips the ones after it (shown as "did not
  // run"), and `--project=mobile-320` runs the others first unless you add `--no-deps`. Running
  // the phone projects side by side would collide on data; two runs would mean two builds (#36).
  workers: 4,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: E2E_BASE_URL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      // Every page at tablet and desktop widths, light and dark, with axe (TASK-033, #4). Runs first,
      // on the fresh seed, before the phone projects submit, decide and import.
      name: 'pages',
      // theme.spec.ts only sets cookies in its own browser context, so it is read-only too (TASK-034).
      testMatch: ['pages.spec.ts', 'theme.spec.ts'],
      workers: 4,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-375',
      testIgnore: ['pages.spec.ts', 'theme.spec.ts'],
      workers: 1,
      dependencies: ['pages'],
      use: {
        ...devices['iPhone 13'],
        browserName: 'chromium',
        viewport: { width: 375, height: 812 },
      },
    },
    {
      name: 'mobile-320',
      testIgnore: ['pages.spec.ts', 'theme.spec.ts'],
      workers: 1,
      // Not alongside mobile-375: both change the same data (submissions, decisions, imports).
      dependencies: ['mobile-375'],
      use: {
        browserName: 'chromium',
        viewport: { width: 320, height: 640 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  // Started in order: the outage server reuses the first one's build.
  webServer: [
    {
      command: `npm run build && npm run start -- -p ${E2E_PORT}`,
      // /login needs no database, so the server is "ready" before the global setup seeds it.
      url: `${E2E_BASE_URL}/login`,
      reuseExistingServer: !process.env.CI,
      timeout: 240_000,
      env: {
        APP_ENV: 'development',
        // As in production: the app role, never the owner (ADR-LeaveTrack-E004).
        DATABASE_URL: appRoleUrl(E2E_DATABASE, TEST_APP_ROLE_PASSWORD),
        // The showcase tool on HR's home (TASK-052): checked, never run — the database is shared.
        DEMO_TOOLS: 'true',
        ...SUPABASE_PLACEHOLDERS,
      },
    },
    {
      command: `npm run start -- -p ${E2E_OUTAGE_PORT}`,
      url: `${E2E_OUTAGE_URL}/login`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: {
        APP_ENV: 'development',
        // Port 1: nothing listens, so every connection is refused — a database that's down.
        DATABASE_URL: 'postgres://leavetrack_app:unused@127.0.0.1:1/leavetrack_e2e',
        ...SUPABASE_PLACEHOLDERS,
      },
    },
  ],
});
