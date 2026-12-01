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

/** Test-only password for the app role on the throwaway e2e server (never a real one). */
export const E2E_APP_ROLE_PASSWORD = 'e2e-app-role-password';
