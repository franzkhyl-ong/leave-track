import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/api/errors';
import { API_LIMITS, claimApiRequest } from '@/lib/data/rate-limits';
import { USER_IDS } from '@/lib/mock/fixtures';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/** TASK-027 AC3/AC4 — per-user API limits against real Postgres (#17, OWASP API4). */

vi.mock('@/lib/monitoring/sentry', () => ({ captureMessage: vi.fn() }));

let db: TestDatabase;
let sql: postgres.Sql;

beforeAll(async () => {
  db = await createTestDatabase({ max: 4 });
  sql = db.sql;
  await db.applySeed();
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

async function claim(
  userId: string,
  action: 'submit' | 'decide' | 'cancel' | 'export' | 'calendar' | 'cto_grant' | 'demo_accrual',
) {
  return claimApiRequest(userId, action, sql).then(
    () => null,
    (error: unknown) => error,
  );
}

describe('per-user API limits', () => {
  it('AC3: 20 submissions an hour pass; the 21st is RATE_LIMITED with when to retry', async () => {
    for (let i = 0; i < API_LIMITS.submit.limit; i += 1) {
      expect(await claim(USER_IDS.maya, 'submit')).toBeNull();
    }
    const error = await claim(USER_IDS.maya, 'submit');
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('RATE_LIMITED');
    expect((error as AppError).status).toBe(429);
    expect((error as AppError).message).toMatch(/too often — try again in \d+ minutes?\./);
    const retry = (error as AppError).retryAfterSeconds!;
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(API_LIMITS.submit.windowMinutes * 60);
  });

  it('counts each user and each action separately', async () => {
    expect(await claim(USER_IDS.liam, 'submit')).toBeNull(); // Maya's limit isn't Liam's
    expect(await claim(USER_IDS.maya, 'decide')).toBeNull(); // nor her submissions her decisions
  });

  it('limits cancelling too — the database accepts the action (TASK-036)', async () => {
    for (let i = 0; i < API_LIMITS.cancel.limit; i += 1) {
      expect(await claim(USER_IDS.aisha, 'cancel')).toBeNull();
    }
    expect((await claim(USER_IDS.aisha, 'cancel')) as AppError).toMatchObject({
      code: 'RATE_LIMITED',
    });
    await expect(
      sql`insert into api_rate_limits (user_id, action, window_start, count)
          values (${USER_IDS.aisha}, 'delete', now(), 1)`,
    ).rejects.toThrow(/api_rate_limits_action_check/);
  });

  it('limits the audit export to 10 an hour — the database accepts the action (TASK-037)', async () => {
    for (let i = 0; i < API_LIMITS.export.limit; i += 1) {
      expect(await claim(USER_IDS.priya, 'export')).toBeNull();
    }
    expect((await claim(USER_IDS.priya, 'export')) as AppError).toMatchObject({
      code: 'RATE_LIMITED',
    });
  });

  it('limits calendar files to 30 an hour — the database accepts the action (TASK-044)', async () => {
    for (let i = 0; i < API_LIMITS.calendar.limit; i += 1) {
      expect(await claim(USER_IDS.liam, 'calendar')).toBeNull();
    }
    expect((await claim(USER_IDS.liam, 'calendar')) as AppError).toMatchObject({
      code: 'RATE_LIMITED',
    });
  });

  it('limits crediting CTO to 60 an hour — the database accepts the action (TASK-046)', async () => {
    for (let i = 0; i < API_LIMITS.cto_grant.limit; i += 1) {
      expect(await claim(USER_IDS.daniel, 'cto_grant')).toBeNull();
    }
    expect((await claim(USER_IDS.daniel, 'cto_grant')) as AppError).toMatchObject({
      code: 'RATE_LIMITED',
    });
  });

  it('limits the early accrual to 3 an hour — the database accepts the action (TASK-052)', async () => {
    expect(API_LIMITS.demo_accrual).toEqual({ limit: 3, windowMinutes: 60 });
    for (let i = 0; i < API_LIMITS.demo_accrual.limit; i += 1) {
      expect(await claim(USER_IDS.priya, 'demo_accrual')).toBeNull();
    }
    expect((await claim(USER_IDS.priya, 'demo_accrual')) as AppError).toMatchObject({
      code: 'RATE_LIMITED',
    });
  });

  it('starts again in the next window', async () => {
    await sql`
      update api_rate_limits set window_start = window_start - interval '2 hours'
      where user_id = ${USER_IDS.maya} and action = 'submit'`;
    expect(await claim(USER_IDS.maya, 'submit')).toBeNull();
  });

  it('AC4: holds the limit exactly when many requests arrive at once', async () => {
    const { limit } = API_LIMITS.decide;
    // One slot left; ten requests at once (4 connections) — the upsert admits exactly one.
    await sql`
      insert into api_rate_limits (user_id, action, window_start, count)
      values (${USER_IDS.daniel}, 'decide',
              date_bin(interval '10 minutes', now(), timestamptz '2000-01-01 00:00:00+00'),
              ${limit - 1})`;
    const results = await Promise.all(
      Array.from({ length: 10 }, () => claim(USER_IDS.daniel, 'decide')),
    );
    expect(results.filter((r) => r === null)).toHaveLength(1);
    expect(results.filter((r) => r instanceof AppError)).toHaveLength(9);
    const [{ count }] = await sql<[{ count: number }]>`
      select count from api_rate_limits where user_id = ${USER_IDS.daniel} and action = 'decide'`;
    expect(count).toBe(limit + 9);
  });
});
