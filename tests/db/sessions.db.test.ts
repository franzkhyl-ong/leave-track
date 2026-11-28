import { createHash } from 'node:crypto';
import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  claimAttempt,
  createSession,
  findSession,
  findUserByEmail,
  markAttemptSucceeded,
  revokeSession,
} from '@/lib/data/sessions';
import { USER_IDS } from '@/lib/mock/fixtures';
import { mintSession } from '../support/sessions';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-019 — sessions and sign-in attempts against real Postgres (ADR-LeaveTrack-E003).
 * Each test makes its own sessions; the role-change test uses a user of its own.
 */

let db: TestDatabase;
let sql: postgres.Sql;

beforeAll(async () => {
  // 8 connections: the race test holds a lock, runs six claims and polls, all at once.
  db = await createTestDatabase({ max: 8 });
  sql = db.sql;
  await db.applySeed();
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

describe('sessions', () => {
  it('starts an 8-hour session and finds its user, role included (TASK-019 AC1)', async () => {
    const { token, expiresAt } = await createSession(USER_IDS.daniel, sql);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const hours = (expiresAt.getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(7.9);
    expect(hours).toBeLessThanOrEqual(8);

    const found = await findSession(token, sql);
    expect(found?.user).toMatchObject({ id: USER_IDS.daniel, role: 'manager' });
  });

  it('stores only a hash of the token', async () => {
    const { token } = await createSession(USER_IDS.maya, sql);
    const hash = createHash('sha256').update(token).digest();
    const [row] = await sql<[{ count: number }]>`
      select count(*)::int as count from sessions where token_hash = ${hash}`;
    expect(row.count).toBe(1);
    const [raw] = await sql<[{ count: number }]>`
      select count(*)::int as count from sessions
      where encode(token_hash, 'escape') like ${`%${token}%`}`;
    expect(raw.count).toBe(0);
  });

  it('reads the role from users on every lookup, so a change applies at once (#33)', async () => {
    const [{ id }] = await sql<[{ id: string }]>`
      insert into users (name, email, role, manager_id)
      values ('Rita Role', 'rita.role@example.com', 'employee', ${USER_IDS.daniel})
      returning id`;
    const { token } = await createSession(id, sql);
    expect((await findSession(token, sql))?.user.role).toBe('employee');
    await sql`update users set role = 'manager' where id = ${id}`;
    expect((await findSession(token, sql))?.user.role).toBe('manager');
  });

  it('ends a session on sign-out — server-side, not just the cookie (TASK-019 AC4)', async () => {
    const { token } = await createSession(USER_IDS.maya, sql);
    await revokeSession(token, sql);
    expect(await findSession(token, sql)).toBeNull();
    const [row] = await sql<[{ revokedAt: Date | null }]>`
      select revoked_at as "revokedAt" from sessions
      where token_hash = ${createHash('sha256').update(token).digest()}`;
    expect(row.revokedAt).toBeInstanceOf(Date);
    await revokeSession(token, sql); // a second sign-out is a no-op
  });

  it('refuses an expired session', async () => {
    const { token } = await createSession(USER_IDS.maya, sql);
    await sql`
      update sessions set created_at = now() - interval '9 hours', expires_at = now() - interval '1 hour'
      where token_hash = ${createHash('sha256').update(token).digest()}`;
    expect(await findSession(token, sql)).toBeNull();
  });

  it('refuses unknown and malformed tokens without a match', async () => {
    expect(await findSession('b'.repeat(43), sql)).toBeNull();
    expect(await findSession('hr_admin', sql)).toBeNull();
    expect(await findSession(undefined, sql)).toBeNull();
    expect(await findSession("x' or '1'='1", sql)).toBeNull();
  });

  it('finds a session made by the test helper the same way (it mirrors createSession)', async () => {
    const token = await mintSession(sql, USER_IDS.priya);
    expect((await findSession(token, sql))?.user.role).toBe('hr_admin');
  });
});

describe('accounts by email', () => {
  it('matches case-insensitively, and returns null for nobody', async () => {
    expect((await findUserByEmail('  Maya.Santos@EXAMPLE.com ', sql))?.id).toBe(USER_IDS.maya);
    expect(await findUserByEmail('nobody@example.com', sql)).toBeNull();
  });
});

describe('sign-in attempts', () => {
  const LIMITS = { limit: 5, windowMinutes: 15 };

  it('allows the limit, then refuses — counting every code request, but only unconfirmed codes', async () => {
    const email = 'counted@example.com';
    for (let i = 0; i < 3; i += 1) {
      expect(
        await claimAttempt(email, 'send', { limit: 3, windowMinutes: 15 }, sql),
      ).not.toBeNull();
    }
    expect(
      await claimAttempt('COUNTED@example.com', 'send', { limit: 3, windowMinutes: 15 }, sql),
    ).toBeNull();

    // A code that checks out stops counting; one that doesn't (or is still being checked) counts.
    const good = await claimAttempt(email, 'verify', LIMITS, sql);
    await markAttemptSucceeded(good!.attemptId, sql);
    for (let i = 0; i < 5; i += 1)
      expect(await claimAttempt(email, 'verify', LIMITS, sql)).not.toBeNull();
    expect(await claimAttempt(email, 'verify', LIMITS, sql)).toBeNull();
    expect(await claimAttempt('other@example.com', 'verify', LIMITS, sql)).not.toBeNull();
  });

  it('forgets attempts older than the window', async () => {
    const email = 'old@example.com';
    await sql`
      insert into sign_in_attempts (email, kind, succeeded, attempted_at)
      select ${email}, 'verify', false, now() - interval '16 minutes' from generate_series(1, 5)`;
    expect(await claimAttempt(email, 'verify', LIMITS, sql)).not.toBeNull();
  });

  it('holds the limit when six guesses arrive at once (code review, TASK-019)', async () => {
    // Make the race real: a third connection blocks writes to the table, so all six claims start
    // before any can record itself. Reads still go through, so a "count, then insert" claim would
    // see 0 everywhere and let all six past a limit of 5.
    const email = 'raced@example.com';
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let signalLocked!: () => void;
    const locked = new Promise<void>((resolve) => (signalLocked = resolve));
    const holder = sql.begin(async (tx) => {
      await tx`lock table sign_in_attempts in share row exclusive mode`;
      signalLocked();
      await gate;
    });
    await locked;

    const claims = Promise.all(
      Array.from({ length: 6 }, () => claimAttempt(email, 'verify', LIMITS, sql)),
    );
    try {
      const deadline = Date.now() + 5_000;
      for (let waiting = 0; waiting < 6;) {
        if (Date.now() > deadline) throw new Error(`Only ${waiting} of 6 claims reached a lock`);
        await new Promise((resolve) => setTimeout(resolve, 20));
        [{ waiting }] = await sql<[{ waiting: number }]>`
          select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`;
      }
    } finally {
      release();
      await holder;
    }

    const results = await claims;
    expect(results.filter(Boolean)).toHaveLength(5);
    const [{ count }] = await sql<[{ count: number }]>`
      select count(*)::int as count from sign_in_attempts where email = ${email}`;
    expect(count).toBe(5);
  });
});
