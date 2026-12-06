import type postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PRUNE_RETENTION, pruneStaleRows } from '@/lib/data/prune';
import { claimAttempt, createSession, findSession, SIGN_IN_LIMITS } from '@/lib/data/sessions';
import { USER_IDS } from '@/lib/mock/fixtures';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-031 AC1 — the daily prune against real Postgres (backlog #43): what goes, and — the
 * negative cases — what must stay: a live session, anything a limit still counts, and every
 * decision record. Rows are placed in time directly, a little either side of each cut-off. That
 * it works as the app role, and only on these three tables, is tests/db/app-role.db.test.ts.
 */

let db: TestDatabase;
let sql: postgres.Sql;

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
  await db.applySeed();
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

beforeEach(async () => {
  // These three tables aren't records, so the test can start each case from empty.
  await sql`delete from sessions`;
  await sql`delete from sign_in_attempts`;
  await sql`delete from api_rate_limits`;
});

/** A session created `createdAgo` ago that ends `expiresIn` from now (negative: in the past). */
async function session(createdAgo: string, expiresIn: string, revokedAgo?: string) {
  const [row] = await sql<[{ id: string }]>`
    insert into sessions (token_hash, user_id, created_at, expires_at, revoked_at)
    values (
      sha256(convert_to(gen_random_uuid()::text, 'UTF8')),
      ${USER_IDS.maya},
      now() - ${createdAgo}::interval,
      now() + ${expiresIn}::interval,
      ${revokedAgo === undefined ? null : sql`now() - ${revokedAgo}::interval`}
    )
    returning id`;
  return row.id;
}

async function attempt(ago: string, email = 'maya.santos@example.com', client = 'client-a') {
  await sql`
    insert into sign_in_attempts (email, kind, succeeded, client_key, attempted_at)
    values (${email}, 'send', true, ${client}, now() - ${ago}::interval)`;
}

async function rateWindow(ago: string, action: 'submit' | 'decide' = 'submit') {
  await sql`
    insert into api_rate_limits (user_id, action, window_start, count)
    values (${USER_IDS.liam}, ${action}, now() - ${ago}::interval, 3)`;
}

async function ids(table: 'sessions'): Promise<string[]> {
  return (await sql<{ id: string }[]>`select id from ${sql(table)} order by id`).map((r) => r.id);
}

async function count(table: 'sessions' | 'sign_in_attempts' | 'api_rate_limits') {
  const [row] = await sql<[{ n: number }]>`select count(*)::int as n from ${sql(table)}`;
  return row.n;
}

describe('AC1: sessions', () => {
  it('deletes sessions expired or revoked more than 30 days ago — and keeps every other one', async () => {
    const expiredLongAgo = await session('31 days 8 hours', '-31 days');
    const revokedLongAgo = await session('40 days', '-39 days 16 hours', '31 days');
    // Kept:
    const expired29DaysAgo = await session('29 days 8 hours', '-29 days');
    const revokedYesterday = await session('2 days', '-1 day 16 hours', '1 day');
    const revoked31DaysAgoNotExpired = await session('31 days 1 hour', '1 hour', '31 days');
    const { token } = await createSession(USER_IDS.maya, sql); // a live one

    const result = await pruneStaleRows(sql);

    expect(result.sessions).toBe(3);
    const kept = await ids('sessions');
    expect(kept).not.toContain(expiredLongAgo);
    expect(kept).not.toContain(revokedLongAgo);
    expect(kept).not.toContain(revoked31DaysAgoNotExpired); // revoked long ago: dead already
    expect(kept).toEqual(expect.arrayContaining([expired29DaysAgo, revokedYesterday]));
    expect(kept).toHaveLength(3);
    // The live session still signs its user in.
    expect((await findSession(token, sql))?.user.id).toBe(USER_IDS.maya);
  });
});

describe('AC1: sign-in attempts', () => {
  it('deletes attempts older than a day, and keeps recent ones', async () => {
    await attempt('25 hours');
    await attempt('3 days');
    await attempt('23 hours');
    await attempt('10 minutes');

    const result = await pruneStaleRows(sql);

    expect(result.signInAttempts).toBe(2);
    expect(await count('sign_in_attempts')).toBe(2);
  });

  it('never deletes an attempt a sign-in limit still counts', async () => {
    // As many code requests as the per-address-and-client limit allows, all inside the window.
    for (let i = 0; i < SIGN_IN_LIMITS.send.pair; i += 1) await attempt('5 minutes');
    await pruneStaleRows(sql);
    expect(await claimAttempt('maya.santos@example.com', 'send', 'client-a', sql)).toEqual({
      blocked: 'pair',
    });
  });
});

describe('AC1: API rate-limit windows', () => {
  it('deletes windows that started more than a day ago, and keeps the current one', async () => {
    await rateWindow('25 hours');
    await rateWindow('2 days', 'decide');
    await rateWindow('5 minutes');
    await rateWindow('23 hours', 'decide');

    const result = await pruneStaleRows(sql);

    expect(result.apiRateLimits).toBe(2);
    expect(await count('api_rate_limits')).toBe(2);
  });
});

describe('the run', () => {
  it('returns only counts, and a second run finds nothing to delete', async () => {
    await session('31 days 8 hours', '-31 days');
    await attempt('2 days');
    await rateWindow('2 days');

    expect(await pruneStaleRows(sql)).toEqual({ sessions: 1, signInAttempts: 1, apiRateLimits: 1 });
    expect(await pruneStaleRows(sql)).toEqual({ sessions: 0, signInAttempts: 0, apiRateLimits: 0 });
  });

  it('leaves every record alone — requests, decisions, audit, balances, imports, policy changes', async () => {
    const tables = [
      'users',
      'leave_requests',
      'audit_log',
      'leave_balances',
      'leave_policies',
      'leave_types',
      'accrual_runs',
      'staff_imports',
      'policy_changes',
    ] as const;
    const before = await Promise.all(
      tables.map(async (table) => {
        const [row] = await sql<[{ n: number }]>`select count(*)::int as n from ${sql(table)}`;
        return row.n;
      }),
    );
    expect(before.reduce((a, b) => a + b)).toBeGreaterThan(0);
    await session('31 days 8 hours', '-31 days');
    await pruneStaleRows(sql);
    const after = await Promise.all(
      tables.map(async (table) => {
        const [row] = await sql<[{ n: number }]>`select count(*)::int as n from ${sql(table)}`;
        return row.n;
      }),
    );
    expect(after).toEqual(before);
  });

  it('keeps 30 days of sessions and a day of attempts and windows', () => {
    expect(PRUNE_RETENTION).toEqual({
      sessionDays: 30,
      signInAttemptHours: 24,
      rateLimitHours: 24,
    });
  });
});
