import postgres from 'postgres';
import { mintSession } from '../support/sessions';
import { enableAppRoleLogin, resetNamedDatabase, TEST_APP_ROLE_PASSWORD } from '../support/test-db';
import { E2E_DATABASE, E2E_SIGN_IN } from './config';

/**
 * Every run starts from the seed, so submissions from an earlier run can't 409. Then it signs
 * in one seeded user per role the way the app would after a code is checked: a real session
 * row (ADR-LeaveTrack-E003). The tokens reach the tests through the environment.
 * The app server connects as the app role (ADR-LeaveTrack-E004), as in production, so every
 * e2e test also proves its grants are enough.
 */
export default async function globalSetup() {
  const url = await resetNamedDatabase(E2E_DATABASE);
  await enableAppRoleLogin(TEST_APP_ROLE_PASSWORD);
  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  try {
    for (const [role, email] of Object.entries(E2E_SIGN_IN)) {
      const [user] = await sql<[{ id: string }?]>`select id from users where email = ${email}`;
      if (!user) throw new Error(`Seeded ${role} ${email} is missing`);
      process.env[`E2E_SESSION_${role.toUpperCase()}`] = await mintSession(sql, user.id);
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}
