import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';

/**
 * Throwaway database per DB test file: create → apply every migration in order →
 * (optionally seed) → drop. Needs TEST_DATABASE_URL (see README).
 */

// `__dirname`, not `import.meta.url`: Playwright loads this file as CommonJS (Vitest supports both).
const ROOT = join(__dirname, '../..');
export const MIGRATIONS_DIR = join(ROOT, 'supabase/migrations');
const SEED_PATH = join(ROOT, 'supabase/seed.sql');

export const migrationFiles = readdirSync(MIGRATIONS_DIR)
  .filter((name) => name.endsWith('.sql'))
  .sort();

const quiet = { onnotice: () => undefined };

function adminUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error(
      'TEST_DATABASE_URL is not set. Start a throwaway Postgres with `npm run db:test:up`, then run ' +
        '`TEST_DATABASE_URL=postgres://postgres:postgres@localhost:55432/postgres npm run test:db`.',
    );
  }
  return url;
}

async function connectWithRetry(
  url: string,
  options: postgres.Options<Record<string, postgres.PostgresType>> = {},
  attempts = 30,
): Promise<postgres.Sql> {
  for (let attempt = 1; ; attempt += 1) {
    const client = postgres(url, { max: 1, ...quiet, ...options });
    try {
      await client`select 1`;
      return client;
    } catch (error) {
      await client.end({ timeout: 1 });
      if (attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

function withDatabase(url: string, database: string): string {
  const parsed = new URL(url);
  parsed.pathname = `/${database}`;
  return parsed.toString();
}

export interface TestDatabase {
  sql: postgres.Sql;
  /** The throwaway database's name, e.g. to connect as the app role (`appRoleUrl`). */
  name: string;
  applySeed: () => Promise<unknown>;
  drop: () => Promise<void>;
}

/** `max` > 1 lets a test run real concurrent transactions. */
export async function createTestDatabase({
  max = 1,
}: { max?: number } = {}): Promise<TestDatabase> {
  const admin = await connectWithRetry(adminUrl());
  const name = `lt_test_${randomBytes(4).toString('hex')}`;
  await admin.unsafe(`create database ${name}`);
  const sql = await connectWithRetry(withDatabase(adminUrl(), name), { max });
  for (const file of migrationFiles) {
    await sql.unsafe(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
  }
  return {
    sql,
    name,
    applySeed: () => sql.unsafe(readFileSync(SEED_PATH, 'utf8')),
    drop: async () => {
      await sql.end({ timeout: 5 });
      await admin.unsafe(`drop database if exists ${name} with (force)`);
      await admin.end({ timeout: 5 });
    },
  };
}

/**
 * Rebuilds a database with a fixed name (drop → create → every migration → seed) and returns
 * its URL. For the e2e suite, whose `next start` server needs a known DATABASE_URL.
 */
export async function resetNamedDatabase(name: string): Promise<string> {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Unsafe database name: ${name}`);
  const admin = await connectWithRetry(adminUrl());
  try {
    await admin.unsafe(`drop database if exists ${name} with (force)`);
    await admin.unsafe(`create database ${name}`);
  } finally {
    await admin.end({ timeout: 5 });
  }
  const url = withDatabase(adminUrl(), name);
  const sql = await connectWithRetry(url);
  try {
    for (const file of migrationFiles) {
      await sql.unsafe(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    }
    await sql.unsafe(readFileSync(SEED_PATH, 'utf8'));
  } finally {
    await sql.end({ timeout: 5 });
  }
  return url;
}

/** The app's database role (ADR-LeaveTrack-E004): owns nothing, per-table grants. */
export const APP_ROLE = 'leavetrack_app';

/**
 * The app role's password on throwaway test servers only. One value for every suite: the role is
 * server-wide, so `test:db` and `test:e2e` on one server must not overwrite each other's.
 */
export const TEST_APP_ROLE_PASSWORD = 'test-app-role-password';

/**
 * The URL of a named test database, signed in as the app role with a test-only password, so a
 * test (or the e2e server) runs the app exactly as production does. Call `enableAppRoleLogin`
 * first: the migration creates the role without a login.
 */
export function appRoleUrl(database: string, password: string): string {
  const parsed = new URL(withDatabase(adminUrl(), database));
  parsed.username = APP_ROLE;
  parsed.password = password;
  return parsed.toString();
}

/** Gives the app role a login with a test-only password (server-wide, like every role). */
export async function enableAppRoleLogin(password: string): Promise<void> {
  if (!/^[\w-]+$/.test(password)) throw new Error('Use a plain test password');
  const admin = await connectWithRetry(adminUrl());
  try {
    await admin.unsafe(`alter role ${APP_ROLE} login password '${password}'`);
  } finally {
    await admin.end({ timeout: 5 });
  }
}
