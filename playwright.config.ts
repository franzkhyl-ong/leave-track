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
 * Mobile end-to-end checks (TASK-016, US-06 / BR-05). Needs TEST_DATABASE_URL (any Postgres 17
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
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: E2E_BASE_URL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'mobile-375',
      use: {
        ...devices['iPhone 13'],
        browserName: 'chromium',
        viewport: { width: 375, height: 812 },
      },
    },
    {
      name: 'mobile-320',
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
