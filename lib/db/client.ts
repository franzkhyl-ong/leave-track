import postgres from 'postgres';
import { AppError } from '@/lib/api/errors';
import { DatabaseUnavailableError, isDatabaseKnownDown } from '@/lib/db/availability';
import { getEnv } from '@/lib/env';

/**
 * Single pooled Postgres client — the ONLY way application code reaches the database.
 *
 * - Connects through Supabase's pooler (DATABASE_URL, port 6543, transaction mode),
 *   never the direct URL. Transaction mode does not support prepared statements,
 *   hence `prepare: false`.
 * - Created lazily on first use so the app builds and runs without credentials.
 * - Cached on globalThis so dev-server hot reloads don't leak pools.
 * - While the database is known to be down (lib/db/availability.ts, TASK-030), fails at once
 *   instead of waiting on another connection; a connection attempt gives up after 3 s.
 *
 * Security (BR-02): manager-scoped queries MUST filter `manager_id` in SQL itself.
 */
const globalForDb = globalThis as unknown as { __leaveTrackSql?: postgres.Sql };

export function isDatabaseConfigured(): boolean {
  return Boolean(getEnv().DATABASE_URL);
}

export function getDb(): postgres.Sql {
  if (isDatabaseKnownDown()) throw new DatabaseUnavailableError();
  if (globalForDb.__leaveTrackSql) return globalForDb.__leaveTrackSql;

  const url = getEnv().DATABASE_URL;
  if (!url) {
    throw new AppError('SERVICE_UNAVAILABLE', 'Database is not configured');
  }

  const sql = postgres(url, {
    prepare: false,
    // Serverless functions run many instances; keep each pool small — Supavisor does the pooling.
    max: 5,
    idle_timeout: 20,
    connect_timeout: 3,
    connection: { application_name: 'leave-track' },
  });
  globalForDb.__leaveTrackSql = sql;
  return sql;
}
