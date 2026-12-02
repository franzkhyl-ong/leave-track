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
  NODE_ENV: z.enum(['development', 'production', 'test']).optional(),
  DATABASE_URL: z.url().optional(),
  DIRECT_URL: z.url().optional(),
  CRON_SECRET: z.string().min(16).optional(),
  // Supabase Auth sends and verifies sign-in codes, server-side only (ADR-LeaveTrack-E003).
  SUPABASE_URL: z.url().optional(),
  SUPABASE_ANON_KEY: z.string().min(20).optional(),
  VERCEL_GIT_COMMIT_SHA: z.string().optional(),
  // Error tracking and the accrual monitor (TASK-023, ADR-LeaveTrack-E005). Server-only. Checked
  // where it's used, not here: a mistyped DSN turns reporting off — it never takes the app down.
  SENTRY_DSN: z.string().optional(),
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
  const { APP_ENV, VERCEL_ENV, NODE_ENV, ...rest } = parsed.data;
  cached = { ...rest, VERCEL_ENV, NODE_ENV, APP_ENV: APP_ENV ?? inferAppEnv(VERCEL_ENV, NODE_ENV) };
  return cached;
}

/**
 * Fail closed: without an explicit APP_ENV, a Vercel production deploy or any
 * production Node build (`next start`, Docker) is treated as production.
 */
function inferAppEnv(vercelEnv: Env['VERCEL_ENV'], nodeEnv: Env['NODE_ENV']): AppEnv {
  if (vercelEnv === 'production') return 'production';
  if (vercelEnv === 'preview') return 'staging';
  if (vercelEnv === 'development') return 'development';
  return nodeEnv === 'production' ? 'production' : 'development';
}
