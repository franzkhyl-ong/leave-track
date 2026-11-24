import { withErrorHandling } from '@/lib/api/handler';
import { fail, ok } from '@/lib/api/response';
import { getDb, isDatabaseConfigured } from '@/lib/db/client';
import { getEnv } from '@/lib/env';
import { logger } from '@/lib/logger';

type DatabaseStatus = 'ok' | 'not_configured' | 'unreachable';

const DB_TIMEOUT_MS = 2000;

async function checkDatabase(): Promise<DatabaseStatus> {
  if (!isDatabaseConfigured()) return 'not_configured';
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const sql = getDb();
    await Promise.race([
      sql`select 1`,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Database ping timed out')), DB_TIMEOUT_MS);
      }),
    ]);
    return 'ok';
  } catch (error) {
    logger.error({ err: error }, 'Health check: database unreachable');
    return 'unreachable';
  } finally {
    clearTimeout(timer);
  }
}

/** Public liveness/readiness probe. Pings the database only when one is configured. */
export const GET = withErrorHandling(async () => {
  const database = await checkDatabase();
  if (database === 'unreachable') {
    return fail('SERVICE_UNAVAILABLE', 'Database unreachable', {
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  const env = getEnv();
  return ok(
    {
      status: 'ok' as const,
      environment: env.APP_ENV,
      version: env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local',
      checks: { database },
      timestamp: new Date().toISOString(),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
});
