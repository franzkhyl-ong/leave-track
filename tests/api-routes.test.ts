// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { API_ROUTES, findApiRoute } from '@/lib/api/routes';
import { isPublicPath } from '@/lib/auth/access';
import { checkInPayload } from '@/lib/monitoring/sentry';

/**
 * TASK-028 — the route inventory (OWASP API9) matches the route files exactly: every
 * app/api/**\/route.ts is listed, with exactly the methods it exports, and nothing else is.
 */

const API_DIR = join(process.cwd(), 'app/api');

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === 'route.ts' ? [full] : [];
  });
}

const onDisk = Object.fromEntries(
  routeFiles(API_DIR).map((file) => {
    const path =
      '/api/' +
      relative(API_DIR, file)
        .split(sep)
        .slice(0, -1)
        .map((segment) => segment.replace(/^\[(.+)\]$/, ':$1'))
        .join('/');
    const source = readFileSync(file, 'utf8');
    // `export const GET =`, `export (async) function GET`, and `export { GET }` / `{ x as GET }`.
    const declared = source.matchAll(
      /export\s+(?:const|(?:async\s+)?function)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g,
    );
    const listed = [...source.matchAll(/export\s*\{([^}]*)\}/g)].flatMap((match) =>
      (match[1] ?? '').split(',').map(
        (name) =>
          name
            .trim()
            .split(/\s+as\s+/)
            .pop() ?? '',
      ),
    );
    const methods = [
      ...new Set([
        ...[...declared].map((match) => match[1]),
        ...listed.filter((name) => /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(name)),
      ]),
    ].sort();
    return [path, methods];
  }),
);

describe('the API route inventory', () => {
  it('lists every route file with exactly the methods it exports', () => {
    const listed = Object.fromEntries(
      API_ROUTES.map((route) => [route.path, [...route.methods].sort()]),
    );
    expect(listed).toEqual(onDisk);
  });

  it('only the cron routes skip the origin check', () => {
    expect(API_ROUTES.filter((route) => route.originExempt).map((route) => route.path)).toEqual([
      '/api/jobs/accrual',
      '/api/jobs/prune',
    ]);
  });

  it('matches dynamic segments, and nothing else', () => {
    expect(findApiRoute('/api/leave-requests/abc/decision')?.path).toBe(
      '/api/leave-requests/:id/decision',
    );
    expect(findApiRoute('/api/leave-requests/abc/decision/extra')).toBeNull();
    expect(findApiRoute('/api/nope')).toBeNull();
  });
});

describe('the scheduled jobs (TASK-017, TASK-031)', () => {
  const { crons } = JSON.parse(readFileSync(join(process.cwd(), 'vercel.json'), 'utf8')) as {
    crons: { path: string; schedule: string }[];
  };

  it('vercel.json runs both jobs once a day', () => {
    expect(Object.fromEntries(crons.map((cron) => [cron.path, cron.schedule]))).toEqual({
      '/api/jobs/accrual': '5 0 * * *',
      '/api/jobs/prune': '0 18 * * *',
    });
  });

  it('every cron path is a listed GET route, public to the proxy and exempt from the origin check', () => {
    for (const { path } of crons) {
      const route = findApiRoute(path);
      expect(route?.path).toBe(path);
      expect(route?.methods).toContain('GET'); // what Vercel Cron sends
      expect(route?.originExempt).toBe(true);
      expect(isPublicPath(path)).toBe(true); // no cookie; the handler checks CRON_SECRET
    }
  });

  it('the accrual monitor expects the run when vercel.json schedules it', () => {
    const accrual = crons.find((cron) => cron.path === '/api/jobs/accrual');
    expect(checkInPayload('ok', 0).monitor_config.schedule.value).toBe(accrual?.schedule);
  });
});
