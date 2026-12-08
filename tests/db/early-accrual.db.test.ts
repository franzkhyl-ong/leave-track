import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  nextAccrualPeriod,
  previewAccrual,
  runEarlyAccrual,
  runMonthlyAccrual,
} from '@/lib/data/accrual';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-052 — HR's early accrual and its preview, against real Postgres. The seed says November
 * 2026 is accrued and nothing since, so on 8 December an early run is for January 2027 and catches
 * up December first (#38). The tests run in order, each from the state the previous one left.
 */

let db: TestDatabase;
let sql: postgres.Sql;

const DEC_8 = new Date('2026-12-08T10:00:00Z');
const LEAVER = '00000000-0000-4000-8000-0000000000b1';

type Balances = Map<string, number>;

async function balances(): Promise<Balances> {
  const rows = await sql<{ userId: string; leaveTypeId: string; balance: string }[]>`
    select user_id as "userId", leave_type_id as "leaveTypeId", balance::text as balance
    from leave_balances`;
  return new Map(rows.map((row) => [`${row.userId}/${row.leaveTypeId}`, Number(row.balance)]));
}

async function periods(): Promise<string[]> {
  const rows = await sql<{ period: string }[]>`
    select period::text as period from accrual_runs order by period`;
  return rows.map((row) => row.period);
}

beforeAll(async () => {
  db = await createTestDatabase({ max: 4 });
  sql = db.sql;
  await db.applySeed();
  // A leaver with a policy: never accrues, so never previewed (rule 7).
  await sql`
    insert into users (id, name, email, role, manager_id, deactivated_at)
    values (${LEAVER}, 'Lena Left', 'lena.left@example.com', 'employee', ${USER_IDS.daniel}, now())`;
  await sql`
    insert into leave_policies (user_id, leave_type_id, accrual_per_month)
    values (${LEAVER}, ${LEAVE_TYPE_IDS.vacation}, 1.25)`;
  // An Unpaid policy for someone current: Unpaid never tracks a balance, so it is never previewed
  // or accrued (rule 6) — without it, "never Unpaid" below would have nothing to check.
  await sql`
    insert into leave_policies (user_id, leave_type_id, accrual_per_month)
    values (${USER_IDS.maya}, ${LEAVE_TYPE_IDS.unpaid}, 2)
    on conflict (user_id, leave_type_id) do update set accrual_per_month = 2`;
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

describe('nextAccrualPeriod', () => {
  it('is the first of the month after, in UTC, across the year end', () => {
    expect(nextAccrualPeriod(DEC_8)).toBe('2027-01-01');
    expect(nextAccrualPeriod(new Date('2026-12-31T23:59:59Z'))).toBe('2027-01-01');
    expect(nextAccrualPeriod(new Date('2027-01-01T00:00:00Z'))).toBe('2027-02-01');
  });
});

describe('early accrual (TASK-052)', () => {
  let previewed: Awaited<ReturnType<typeof previewAccrual>>;

  it('previews January, catching up December, and writes nothing (AC2)', async () => {
    const before = await balances();
    const ledgerBefore = await periods();
    previewed = await previewAccrual(nextAccrualPeriod(DEC_8), sql);

    expect(previewed.period).toBe('2027-01-01');
    expect(previewed.claimed).toBe(false);
    expect(previewed.catchUp).toEqual(['2026-12-01']);
    expect(previewed.rows.length).toBeGreaterThan(0);
    for (const row of previewed.rows) {
      expect(row.leaveType).not.toBe('Unpaid');
      expect(row.userId).not.toBe(LEAVER);
      // Two months: the caught-up December, then January.
      expect(row.after).toBeCloseTo(row.now + row.rate * 2, 6);
    }
    expect(await balances()).toEqual(before);
    expect(await periods()).toEqual(ledgerBefore);
  });

  it('runs it through the ledger, adding exactly what the preview showed — nothing else (AC2, AC3)', async () => {
    const before = await balances();
    const result = await runEarlyAccrual({ now: DEC_8 }, sql);
    expect(result).toMatchObject({
      period: '2027-01-01',
      accrued: true,
      caughtUp: ['2026-12-01'],
    });
    expect(await periods()).toEqual(expect.arrayContaining(['2026-12-01', '2027-01-01']));

    const after = await balances();
    const previewedKeys = new Set<string>();
    const ids = await sql<{ id: string; name: string }[]>`select id, name from leave_types`;
    const typeId = new Map(ids.map((type) => [type.name, type.id]));
    for (const row of previewed.rows) {
      const rowKey = `${row.userId}/${typeId.get(row.leaveType)}`;
      previewedKeys.add(rowKey);
      expect(after.get(rowKey), rowKey).toBeCloseTo(row.after, 6);
    }
    // Every other balance row is untouched (Unpaid has none; the leaver's never appears).
    for (const [rowKey, balance] of before) {
      if (!previewedKeys.has(rowKey)) expect(after.get(rowKey), rowKey).toBe(balance);
    }
    expect([...after.keys()].some((rowKey) => rowKey.startsWith(LEAVER))).toBe(false);
    expect(after.has(`${USER_IDS.maya}/${LEAVE_TYPE_IDS.unpaid}`)).toBe(false);
  });

  it('a second run changes nothing and says January is already accrued (AC3)', async () => {
    const before = await balances();
    const again = await runEarlyAccrual({ now: DEC_8 }, sql);
    expect(again).toEqual({
      period: '2027-01-01',
      accrued: false,
      balancesUpdated: 0,
      caughtUp: [],
    });
    expect(await balances()).toEqual(before);
  });

  it('the preview of a claimed month says so and adds nothing', async () => {
    const preview = await previewAccrual('2027-01-01', sql);
    expect(preview.claimed).toBe(true);
    expect(preview.catchUp).toEqual([]);
    for (const row of preview.rows) expect(row.after).toBe(row.now);
  });

  it('the scheduled run on 1 January then skips it', async () => {
    const before = await balances();
    const scheduled = await runMonthlyAccrual({ at: new Date('2027-01-01T00:05:00Z') }, sql);
    expect(scheduled.accrued).toBe(false);
    expect(await balances()).toEqual(before);
  });

  it('two early runs at once add the month once (AC3)', async () => {
    const before = await balances();
    const inJanuary = new Date('2027-01-10T10:00:00Z');
    const results = await Promise.all([
      runEarlyAccrual({ now: inJanuary }, sql),
      runEarlyAccrual({ now: inJanuary }, sql),
    ]);
    expect(results.map((result) => result.accrued).sort()).toEqual([false, true]);
    const policies = await sql<{ userId: string; leaveTypeId: string; rate: string }[]>`
      select p.user_id as "userId", p.leave_type_id as "leaveTypeId",
             p.accrual_per_month::text as rate
      from leave_policies p
      join leave_types t on t.id = p.leave_type_id and t.tracks_balance
      join users u on u.id = p.user_id and u.deactivated_at is null`;
    const after = await balances();
    for (const policy of policies) {
      const rowKey = `${policy.userId}/${policy.leaveTypeId}`;
      expect(after.get(rowKey), rowKey).toBeCloseTo(
        (before.get(rowKey) ?? 0) + Number(policy.rate),
        6,
      );
    }
  });

  it('says when a run would refuse: more than 12 missed months, so nothing is added (code review)', async () => {
    // The ledger now ends at February 2027; June 2028 is 15 months on.
    const far = await previewAccrual('2028-06-01', sql);
    expect(far.claimed).toBe(false);
    expect(far.catchUp.length).toBeGreaterThan(12);
    expect(far.tooFarBehind).toBe(true);
    for (const row of far.rows) expect(row.after).toBe(row.now);
  });

  it('says when its list is cut off (code review)', async () => {
    const cut = await previewAccrual('2027-03-01', sql, { limit: 2 });
    expect(cut.rows).toHaveLength(2);
    expect(cut.truncated).toBe(true);
    const whole = await previewAccrual('2027-03-01', sql);
    expect(whole.truncated).toBe(false);
    expect(whole.rows.slice(0, 2)).toEqual(cut.rows);
  });
});
