import { defineConfig, devices } from '@playwright/test';
import { namedDatabaseUrl } from './tests/support/test-db';
import { E2E_BASE_URL, E2E_DATABASE, E2E_PORT } from './tests/e2e/config';

/**
 * Mobile end-to-end checks (TASK-016, US-06 / BR-05). Needs TEST_DATABASE_URL (any Postgres 17
 * server — see README); the global setup rebuilds the `leavetrack_e2e` database from the seed.
 * The app runs as a production build with APP_ENV=development, which allows the mock sign-in.
 */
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
  webServer: {
    command: `npm run build && npm run start -- -p ${E2E_PORT}`,
    // /login needs no database, so the server is "ready" before the global setup seeds it.
    url: `${E2E_BASE_URL}/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
    env: {
      APP_ENV: 'development',
      DATABASE_URL: namedDatabaseUrl(E2E_DATABASE),
    },
  },
});
