import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getCtoCredits, getCtoGrantees, grantCtoCredit, type Granter } from '@/lib/data/cto';
import { USER_IDS } from '@/lib/mock/fixtures';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-046 — crediting CTO, against real Postgres. Daniel manages Maya, Liam, Aisha, Tomás and
 * Hannah; Sofia manages Noah and Grace; Priya is HR; Daniel and Sofia have no manager, so HR
 * credits them. Manila's today is pinned.
 */

let db: TestDatabase;
let sql: postgres.Sql;
const TODAY = '2027-01-20';
const LEAVER = '00000000-0000-4000-8000-000000000099';
const daniel: Granter = { id: USER_IDS.daniel, role: 'manager' };
const sofia: Granter = { id: USER_IDS.sofia, role: 'manager' };
const priya: Granter = { id: USER_IDS.priya, role: 'hr_admin' };
const maya: Granter = { id: USER_IDS.maya, role: 'employee' };

const input = (
  userId: string,
  fields: Partial<{ days: number; workedOn: string; reason: string }> = {},
) => ({
  userId,
  days: 1,
  workedOn: '2027-01-16',
  reason: 'Weekend release',
  ...fields,
});
const grant = (granter: Granter, userId: string, fields = {}) =>
  grantCtoCredit(granter, input(userId, fields), sql, { today: TODAY });
const count = async () =>
  (await sql<[{ n: number }]>`select count(*)::int as n from cto_credits`)[0].n;

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
  await db.applySeed();
  await sql`
    insert into users (id, name, email, role, manager_id, deactivated_at)
    values (${LEAVER}, 'Lena Left', 'lena.left@example.com', 'employee', ${USER_IDS.daniel}, now())`;
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

describe('who may be credited (AC1)', () => {
  it('a manager credits their own direct report, who then sees it', async () => {
    const outcome = await grant(daniel, USER_IDS.liam);
    expect(outcome).toMatchObject({
      userId: USER_IDS.liam,
      name: 'Liam Chen',
      days: 1,
      workedOn: '2027-01-16',
      expiresOn: '2027-04-16',
    });
    const liam = await getCtoCredits(USER_IDS.liam, sql, { today: TODAY });
    expect(liam.available).toBe(1);
    expect(liam.credits[0]).toMatchObject({
      reason: 'Weekend release',
      grantedBy: { name: 'Daniel Okafor' },
    });
  });

  it('HR credits people with no manager — a manager, or another HR admin', async () => {
    await expect(grant(priya, USER_IDS.daniel)).resolves.toMatchObject({ name: 'Daniel Okafor' });
  });

  it('anyone else gets the same 403 and nothing is written', async () => {
    const before = await count();
    const refusals: Array<[Granter, string]> = [
      [sofia, USER_IDS.maya], // another team's
      [daniel, LEAVER], // a leaver, even on his own team (rule 7)
      [daniel, '00000000-0000-4000-8000-0000000000ff'], // unknown
      [priya, USER_IDS.priya], // HR can't credit themself
      [priya, USER_IDS.maya], // HR on someone who has a manager
      [daniel, USER_IDS.daniel], // a manager on themself
    ];
    for (const [granter, userId] of refusals) {
      await expect(grant(granter, userId)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        message: 'You can only credit CTO to people you review',
      });
    }
    await expect(grant(maya, USER_IDS.liam)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await count()).toBe(before);
  });

  it('the dialog lists exactly the people each approver may credit', async () => {
    const names = async (granter: Granter) =>
      (await getCtoGrantees(granter, sql)).map((person) => person.name);
    expect(await names(daniel)).toEqual([
      'Aisha Bello',
      'Hannah Kim',
      'Liam Chen',
      'Maya Santos',
      'Tomás Rivera',
    ]);
    expect(await names(sofia)).toEqual(['Grace Mensah', 'Noah Fischer']);
    expect(await names(priya)).toEqual(['Daniel Okafor', 'Sofia Lindqvist']);
    await expect(getCtoGrantees(maya, sql)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('what may be credited (AC2)', () => {
  it('the day worked can’t be in the future (Manila’s today is fine)', async () => {
    await expect(grant(daniel, USER_IDS.aisha, { workedOn: '2027-01-21' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'The day worked can’t be in the future',
    });
    await expect(grant(daniel, USER_IDS.aisha, { workedOn: TODAY })).resolves.toBeDefined();
  });

  it('a day whose credit would already have expired is refused; its last day is fine', async () => {
    // 20 Oct + 3 months = 20 Jan: still usable today. 19 Oct's credit ended yesterday.
    await expect(grant(daniel, USER_IDS.aisha, { workedOn: '2026-10-20' })).resolves.toBeDefined();
    await expect(grant(daniel, USER_IDS.aisha, { workedOn: '2026-10-19' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('the database keeps half-day steps even if a caller skips validation', async () => {
    await expect(grant(daniel, USER_IDS.aisha, { days: 0.25 })).rejects.toThrow(/check/);
  });
});

describe('one CTO credit per person per day worked (TASK-047)', () => {
  it('crediting the same person for the same day again is a 409', async () => {
    await grant(daniel, USER_IDS.tomas, { workedOn: '2027-01-12' });
    await expect(grant(daniel, USER_IDS.tomas, { workedOn: '2027-01-12' })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});

describe('a permanent record (AC3)', () => {
  it('a credit is never edited or removed', async () => {
    const { creditId } = await grant(daniel, USER_IDS.hannah);
    await expect(sql`update cto_credits set days = 3 where id = ${creditId}`).rejects.toThrow(
      /permanent record/,
    );
    await expect(sql`delete from cto_credits where id = ${creditId}`).rejects.toThrow(
      /Hard delete is not allowed/,
    );
  });
});
