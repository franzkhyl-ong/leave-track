import { z } from 'zod';

/**
 * Runtime environment configuration. Every variable is optional on Day 0 so the
 * app builds and runs with zero credentials. Server-only — never import from a
 * Client Component.
 */
const envSchema = z.object({
  APP_ENV: z.enum(['development', 'staging', 'production']).optional(),
  VERCEL_ENV: z.enum(['development', 'preview', 'production']).optional(),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  ENABLE_MOCK_AUTH: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  DATABASE_URL: z.url().optional(),
  DIRECT_URL: z.url().optional(),
  CRON_SECRET: z.string().min(16).optional(),
  VERCEL_GIT_COMMIT_SHA: z.string().optional(),
});

export type AppEnv = 'development' | 'staging' | 'production';

export interface Env extends Omit<z.infer<typeof envSchema>, 'APP_ENV'> {
  APP_ENV: AppEnv;
}

let cached: Env | undefined;

/** Treat empty strings (as left by `.env.example`) as unset. */
function readProcessEnv(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => Boolean(entry[1])),
  );
}

export function getEnv(): Env {
  if (cached) return cached;
  const parsed = envSchema.safeParse(readProcessEnv());
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error(`Invalid environment configuration: ${fields}`);
  }
  const { APP_ENV, VERCEL_ENV, ...rest } = parsed.data;
  // Fall back to Vercel's environment so a deployment can never default to "development".
  const appEnv: AppEnv =
    APP_ENV ??
    (VERCEL_ENV === 'production'
      ? 'production'
      : VERCEL_ENV === 'preview'
        ? 'staging'
        : 'development');
  cached = { ...rest, VERCEL_ENV, APP_ENV: appEnv };
  return cached;
}

/**
 * Mock sign-in (ADR-LeaveTrack-E001) must never be reachable in production —
 * the APP_ENV check cannot be overridden by ENABLE_MOCK_AUTH.
 */
export function isMockAuthEnabled(): boolean {
  const env = getEnv();
  return env.APP_ENV !== 'production' && env.ENABLE_MOCK_AUTH;
}
