import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError, type ErrorCode } from '@/lib/api/errors';
import { runMonthlyAccrual } from '@/lib/data/accrual';
import { getPolicyChanges, getPolicyTable, setPolicies } from '@/lib/data/policies';
import { applyStaffImport, previewStaffImport } from '@/lib/data/staff-import';
import { LEAVE_TYPE_IDS, USER_IDS, users } from '@/lib/mock/fixtures';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-022 — HR edits monthly accrual rates, against real Postgres (seeded: everyone has
 * Vacation 1.25 and Sick 0.83). Each test uses its own employees, so none depends on another.
 */

let db: TestDatabase;
let sql: postgres.Sql;

const PRIYA = USER_IDS.priya;
const { vacation: VACATION, sick: SICK, unpaid: UNPAID } = LEAVE_TYPE_IDS;

async function rateOf(userId: string, leaveTypeId: string) {
  const [row] = await sql<{ rate: number }[]>`
    select accrual_per_month::float8 as rate from leave_policies
    where user_id = ${userId} and leave_type_id = ${leaveTypeId}`;
  return row?.rate ?? null;
}
async function changesFor(userId: string) {
  return sql<{ oldRate: number | null; newRate: number; changedBy: string; source: string }[]>`
    select old_rate::float8 as "oldRate", new_rate::float8 as "newRate", changed_by as "changedBy", source
    from policy_changes where user_id = ${userId} order by changed_at, id`;
}
async function expectAppError(promise: Promise<unknown>, code: ErrorCode, message?: RegExp) {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
  if (message) expect((error as AppError).message).toMatch(message);
}

beforeAll(async () => {
  db = await createTestDatabase({ max: 4 });
  sql = db.sql;
  await db.applySeed();
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

describe('TASK-022 AC1 — HR sets a rate, and the next accrual uses it', () => {
  it('changes Maya’s Vacation and Sick, then the next month accrues the new rates', async () => {
    const result = await setPolicies(
      [
        { userId: USER_IDS.maya, leaveTypeId: VACATION, rate: 2, expected: 1.25 },
        { userId: USER_IDS.maya, leaveTypeId: SICK, rate: 1.5, expected: 0.83 },
      ],
      PRIYA,
      sql,
    );
    expect(result).toEqual({ changed: 2 });
    expect(await rateOf(USER_IDS.maya, VACATION)).toBe(2);

    const balance = async (type: string) =>
      Number(
        (
          await sql<[{ b: string }]>`
            select balance::text as b from leave_balances
            where user_id = ${USER_IDS.maya} and leave_type_id = ${type}`
        )[0].b,
      );
    const [vacation, sick] = [await balance(VACATION), await balance(SICK)];
    await runMonthlyAccrual({ at: new Date('2026-12-01T00:05:00Z') }, sql);
    expect(await balance(VACATION)).toBe(vacation + 2);
    expect(await balance(SICK)).toBeCloseTo(sick + 1.5, 2);
  });

  it('sets a first rate for someone who had none', async () => {
    const [{ id }] = await sql<[{ id: string }]>`
      insert into users (name, email, role, manager_id)
      values ('Pol New', 'pol.new@example.com', 'employee', ${USER_IDS.daniel}) returning id`;
    await setPolicies([{ userId: id, leaveTypeId: VACATION, rate: 1, expected: null }], PRIYA, sql);
    expect(await rateOf(id, VACATION)).toBe(1);
    expect(await changesFor(id)).toEqual([
      { oldRate: null, newRate: 1, changedBy: PRIYA, source: 'edit' },
    ]);
  });
});

describe('TASK-022 AC2 — every change is kept: who, when, old, new', () => {
  it('records each real change, newest first, and skips a same-value change', async () => {
    await setPolicies(
      [
        { userId: USER_IDS.liam, leaveTypeId: VACATION, rate: 1.75, expected: 1.25 },
        { userId: USER_IDS.liam, leaveTypeId: SICK, rate: 0.83, expected: 0.83 }, // unchanged
      ],
      PRIYA,
      sql,
    );
    expect(await changesFor(USER_IDS.liam)).toEqual([
      { oldRate: 1.25, newRate: 1.75, changedBy: PRIYA, source: 'edit' },
    ]);
    const [latest] = await getPolicyChanges(50, sql);
    expect(latest).toMatchObject({
      employee: { id: USER_IDS.liam, name: 'Liam Chen' },
      leaveTypeName: 'Vacation',
      oldRate: 1.25,
      newRate: 1.75,
      changedBy: { id: PRIYA, name: 'Priya Raman' },
      source: 'edit',
    });
    expect(Date.parse(latest!.changedAt)).toBeGreaterThan(Date.now() - 60_000);
  });

  it('can’t be changed, deleted or truncated', async () => {
    await expect(sql`update policy_changes set new_rate = 0`).rejects.toThrow(/permanent record/);
    await expect(sql`delete from policy_changes`).rejects.toThrow(/Hard delete is not allowed/);
    await expect(sql`truncate policy_changes`).rejects.toThrow(/Hard delete is not allowed/);
  });
});

describe('refusals — nothing is written', () => {
  it('TASK-022 AC3: refuses a rate for Unpaid, which tracks no balance', async () => {
    await expectAppError(
      setPolicies(
        [{ userId: USER_IDS.aisha, leaveTypeId: UNPAID, rate: 1, expected: null }],
        PRIYA,
        sql,
      ),
      'VALIDATION_ERROR',
      /Unpaid doesn’t track a balance/,
    );
    expect(await rateOf(USER_IDS.aisha, UNPAID)).toBeNull();
  });

  it('refuses a stale rate — someone changed it since the editor opened (409)', async () => {
    await setPolicies(
      [{ userId: USER_IDS.aisha, leaveTypeId: VACATION, rate: 1.5, expected: 1.25 }],
      PRIYA,
      sql,
    );
    await expectAppError(
      setPolicies(
        [{ userId: USER_IDS.aisha, leaveTypeId: VACATION, rate: 3, expected: 1.25 }],
        PRIYA,
        sql,
      ),
      'CONFLICT',
      /Aisha Bello’s Vacation rate changed since you opened it/,
    );
    expect(await rateOf(USER_IDS.aisha, VACATION)).toBe(1.5);
  });

  it('is all or nothing: one bad change in a bulk save writes none', async () => {
    const before = await changesFor(USER_IDS.tomas);
    await expectAppError(
      setPolicies(
        [
          { userId: USER_IDS.tomas, leaveTypeId: VACATION, rate: 2, expected: 1.25 },
          { userId: USER_IDS.hannah, leaveTypeId: VACATION, rate: 2, expected: 9 }, // stale
        ],
        PRIYA,
        sql,
      ),
      'CONFLICT',
    );
    expect(await rateOf(USER_IDS.tomas, VACATION)).toBe(1.25);
    expect(await changesFor(USER_IDS.tomas)).toEqual(before);
  });

  it('refuses a leaver (rule 7)', async () => {
    await sql`update users set deactivated_at = now() where id = ${USER_IDS.grace}`;
    await expectAppError(
      setPolicies(
        [{ userId: USER_IDS.grace, leaveTypeId: VACATION, rate: 2, expected: 1.25 }],
        PRIYA,
        sql,
      ),
      'VALIDATION_ERROR',
      /isn’t on the staff list/,
    );
    await sql`update users set deactivated_at = null where id = ${USER_IDS.grace}`;
  });

  it('refuses the same rate twice in one save', async () => {
    await expectAppError(
      setPolicies(
        [
          { userId: USER_IDS.noah, leaveTypeId: VACATION, rate: 2, expected: 1.25 },
          { userId: USER_IDS.noah, leaveTypeId: VACATION, rate: 3, expected: 1.25 },
        ],
        PRIYA,
        sql,
      ),
      'VALIDATION_ERROR',
      /appears twice/,
    );
  });

  it('the database refuses a rate over 5 days a month, whatever the app sends', async () => {
    await expect(
      sql`update leave_policies set accrual_per_month = 5.01 where user_id = ${USER_IDS.noah}`,
    ).rejects.toThrow(/leave_policies_rate_max/);
  });
});

describe('two HR admins at once', () => {
  it('one wins; the other is told it changed (forced race)', async () => {
    // Hold the editing lock from a third connection so both saves start before either runs.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let signalLocked!: () => void;
    const locked = new Promise<void>((resolve) => (signalLocked = resolve));
    const holder = sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtextextended('leave-policies', 0))`;
      signalLocked();
      await gate;
    });
    await locked;
    const saves = Promise.allSettled([
      setPolicies(
        [{ userId: USER_IDS.hannah, leaveTypeId: SICK, rate: 1, expected: 0.83 }],
        PRIYA,
        sql,
      ),
      setPolicies(
        [{ userId: USER_IDS.hannah, leaveTypeId: SICK, rate: 2, expected: 0.83 }],
        PRIYA,
        sql,
      ),
    ]);
    try {
      const deadline = Date.now() + 5_000;
      for (let waiting = 0; waiting < 2;) {
        if (Date.now() > deadline) throw new Error(`Only ${waiting} of 2 saves reached the lock`);
        await new Promise((resolve) => setTimeout(resolve, 20));
        [{ waiting }] = await sql<[{ waiting: number }]>`
          select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`;
      }
    } finally {
      release();
      await holder;
    }
    const results = await saves;
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((rejected.reason as AppError).code).toBe('CONFLICT');
    expect(await changesFor(USER_IDS.hannah)).toHaveLength(1);
  });
});

describe('the staff import records the default rates it sets (decision 4)', () => {
  it('a new person’s Vacation and Sick defaults appear in the history, by the importer', async () => {
    const email = new Map(users.map((user) => [user.id, user.email]));
    const text = [
      'name,email,role,manager_email',
      ...users.map(
        (user) =>
          `${user.name},${user.email},${user.role},${user.managerId ? email.get(user.managerId) : ''}`,
      ),
      'Hugo Hale,hugo.hale@example.com,hr_admin,',
      'Pol New,pol.new@example.com,employee,daniel.okafor@example.com',
    ].join('\n');
    const preview = await previewStaffImport(text, PRIYA, sql);
    if (!preview.valid) throw new Error(JSON.stringify(preview));
    await applyStaffImport(text, preview.fingerprint, PRIYA, sql);
    const [hugo] = await sql<
      [{ id: string }]
    >`select id from users where email = 'hugo.hale@example.com'`;
    const history = await changesFor(hugo.id);
    expect(history).toHaveLength(2);
    expect(
      new Set(history.map((h) => `${h.oldRate}→${h.newRate} ${h.source} ${h.changedBy}`)),
    ).toEqual(new Set([`null→1.25 import ${PRIYA}`, `null→0.83 import ${PRIYA}`]));
    // The policies page shows only current staff, the new person included.
    expect((await getPolicyTable(sql)).rows.map((row) => row.user.email)).toContain(
      'hugo.hale@example.com',
    );
  });
});
