// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The scheduled jobs' shared caller check (lib/api/cron.ts, TASK-031). Each job's route test
 * covers it at the HTTP boundary; this pins the check itself, for any input.
 * lib/env caches its result, so each case re-imports after stubbing env.
 */

const SECRET = 'test-cron-secret-0123456789';

async function load(secret: string) {
  vi.stubEnv('APP_ENV', 'production');
  vi.stubEnv('CRON_SECRET', secret);
  vi.resetModules();
  // Re-imported together: after resetModules, AppError is a fresh class too.
  const [{ assertCronCaller }, { AppError }] = await Promise.all([
    import('@/lib/api/cron'),
    import('@/lib/api/errors'),
  ]);
  return (header: string | undefined, job = 'Prune'): string => {
    try {
      assertCronCaller(request(header), job);
      return 'allowed';
    } catch (error) {
      return error instanceof AppError ? `${error.status} ${error.message}` : 'threw';
    }
  };
}

function request(authorization?: string) {
  return new NextRequest('http://localhost:3000/api/jobs/prune', {
    headers: authorization === undefined ? {} : { authorization },
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('assertCronCaller', () => {
  it('lets through exactly "Bearer <secret>"', async () => {
    const check = await load(SECRET);
    expect(check(`Bearer ${SECRET}`)).toBe('allowed');
  });

  it.each([
    ['nothing', undefined],
    ['an empty header', ''],
    ['the secret without "Bearer"', SECRET],
    ['a prefix of the token', `Bearer ${SECRET.slice(0, -1)}`],
    ['the token plus one character', `Bearer ${SECRET}0`],
    ['a very long header', `Bearer ${'x'.repeat(10_000)}`],
    ['lower-case "bearer"', `bearer ${SECRET}`],
  ])('refuses %s with a 401', async (_, header) => {
    const check = await load(SECRET);
    expect(check(header)).toBe('401 Authentication required');
  });

  it('fails closed when no secret is configured, naming the job', async () => {
    const check = await load('');
    expect(check('Bearer ')).toBe('503 Prune job is not configured');
    expect(check('Bearer ', 'Accrual')).toBe('503 Accrual job is not configured');
  });
});
