import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMonthlyAccrual } from '@/lib/data/accrual';
import { LAST_ACCRUAL_AT, LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-017 — the monthly accrual job against real Postgres (US-07, ADR-LeaveTrack-E002).
 * The seed says November 2026 is already accrued (LAST_ACCRUAL_AT). The tests then walk the
 * ledger forward a month at a time — December, January, a skipped February, … — so they run in
 * order, each starting from the state the previous one left.
 */

let db: TestDatabase;
let sql: postgres.Sql;

type Snapshot = Map<string, { balance: number; updatedAt: string | null }>;

const key = (userId: string, leaveTypeId: string) => `${userId}/${leaveTypeId}`;
const round2 = (value: number) => Math.round(value * 100) / 100;

/** Every balance row, read as exact decimal text. */
async function snapshot(): Promise<Snapshot> {
  const rows = await sql<
    { userId: string; leaveTypeId: string; balance: string; updatedAt: Date | null }[]
  >`
    select user_id as "userId", leave_type_id as "leaveTypeId", balance::text as balance,
           updated_at as "updatedAt"
    from leave_balances`;
  return new Map(
    rows.map((row) => [
      key(row.userId, row.leaveTypeId),
      { balance: Number(row.balance), updatedAt: row.updatedAt?.toISOString() ?? null },
    ]),
  );
}

/** Policies for types that track a balance — exactly what one run must add. */
async function trackedAccruals(): Promise<Map<string, number>> {
  const rows = await sql<{ userId: string; leaveTypeId: string; accrual: string }[]>`
    select p.user_id as "userId", p.leave_type_id as "leaveTypeId",
           p.accrual_per_month::text as accrual
    from leave_policies p
    join leave_types t on t.id = p.leave_type_id and t.tracks_balance`;
  return new Map(rows.map((row) => [key(row.userId, row.leaveTypeId), Number(row.accrual)]));
}

async function ledger(period: string) {
  const [row] = await sql<{ ranAt: Date; balancesUpdated: number }[]>`
    select ran_at as "ranAt", balances_updated as "balancesUpdated"
    from accrual_runs where period = ${period}`;
  return row;
}

/** Each tracked policy's balance went up by exactly its accrual; every other row is untouched. */
async function expectOneAccrual(before: Snapshot, period: string) {
  const after = await snapshot();
  const accruals = await trackedAccruals();
  const run = await ledger(period);
  expect(run).toBeDefined();
  for (const [rowKey, accrual] of accruals) {
    expect(after.get(rowKey), rowKey).toEqual({
      balance: round2((before.get(rowKey)?.balance ?? 0) + accrual),
      updatedAt: run!.ranAt.toISOString(),
    });
  }
  for (const [rowKey, row] of before) {
    if (!accruals.has(rowKey)) expect(after.get(rowKey), rowKey).toEqual(row);
  }
  expect(after.size).toBe(new Set([...before.keys(), ...accruals.keys()]).size);
  expect(run!.balancesUpdated).toBe(accruals.size);
}

const at = (iso: string) => ({ at: new Date(iso) });

// Edge cases added before December's run:
// - Nadia has a Vacation policy and no balance rows (a new hire): she gets a row.
// - Nadia also has an Unpaid policy: Unpaid doesn't track a balance, so it is ignored (US-08).
// - Owen has a Sick policy and a Sick row a decision created (negative, never accrued).
// - Pat has a balance row and no policy at all: never touched.
const NADIA = '00000000-0000-4000-8000-0000000000a1';
const OWEN = '00000000-0000-4000-8000-0000000000a2';
const PAT = '00000000-0000-4000-8000-0000000000a3';

beforeAll(async () => {
  // 4 connections: the race test holds a lock, runs two jobs and polls, all at once.
  db = await createTestDatabase({ max: 4 });
  sql = db.sql;
  await db.applySeed();
  await sql`
    insert into users (id, name, email, role, manager_id) values
      (${NADIA}, 'Nadia New', 'nadia.new@example.com', 'employee', ${USER_IDS.daniel}),
      (${OWEN}, 'Owen Overdrawn', 'owen.overdrawn@example.com', 'employee', ${USER_IDS.daniel}),
      (${PAT}, 'Pat Nopolicy', 'pat.nopolicy@example.com', 'employee', ${USER_IDS.daniel})`;
  await sql`
    insert into leave_policies (user_id, leave_type_id, accrual_per_month) values
      (${NADIA}, ${LEAVE_TYPE_IDS.vacation}, 1.25),
      (${NADIA}, ${LEAVE_TYPE_IDS.unpaid}, 2),
      (${OWEN}, ${LEAVE_TYPE_IDS.sick}, 0.83)`;
  await sql`
    insert into leave_balances (user_id, leave_type_id, balance, updated_at) values
      (${OWEN}, ${LEAVE_TYPE_IDS.sick}, -2, null),
      (${PAT}, ${LEAVE_TYPE_IDS.vacation}, 5, ${LAST_ACCRUAL_AT})`;
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

describe('monthly accrual (US-07)', () => {
  it('treats the seeded November as already accrued: a run this month changes nothing', async () => {
    const before = await snapshot();
    const result = await runMonthlyAccrual(at('2026-11-27T09:00:00Z'), sql);
    expect(result).toEqual({
      period: '2026-11-01',
      accrued: false,
      balancesUpdated: 0,
      previousPeriodMissing: false,
    });
    expect(await snapshot()).toEqual(before);
  });

  it('AC1: one run adds exactly each policy’s accrual_per_month — and nothing else', async () => {
    const before = await snapshot();
    const result = await runMonthlyAccrual(at('2026-12-01T00:05:00Z'), sql);
    expect(result).toEqual({
      period: '2026-12-01',
      accrued: true,
      balancesUpdated: 22, // 10 seeded users × Vacation + Sick, plus Nadia and Owen
      previousPeriodMissing: false,
    });
    await expectOneAccrual(before, '2026-12-01');

    const after = await snapshot();
    // The PRD's example: a 1.25-day Vacation policy adds exactly 1.25 (Maya: 3 → 4.25).
    expect(after.get(key(USER_IDS.maya, LEAVE_TYPE_IDS.vacation))?.balance).toBe(4.25);
    expect(after.get(key(USER_IDS.maya, LEAVE_TYPE_IDS.sick))?.balance).toBe(7.47);
    expect(after.get(key(NADIA, LEAVE_TYPE_IDS.vacation))?.balance).toBe(1.25);
    expect(after.get(key(OWEN, LEAVE_TYPE_IDS.sick))?.balance).toBe(-1.17);
    expect(after.get(key(PAT, LEAVE_TYPE_IDS.vacation))).toEqual(
      before.get(key(PAT, LEAVE_TYPE_IDS.vacation)),
    );
    const [{ unpaidRows }] = await sql<[{ unpaidRows: number }]>`
      select count(*)::int as "unpaidRows" from leave_balances
      where leave_type_id = ${LEAVE_TYPE_IDS.unpaid}`;
    expect(unpaidRows).toBe(0);
  });

  it('AC2: running again in the same month is a no-op — balances, as-of dates and the ledger', async () => {
    const before = await snapshot();
    const runBefore = await ledger('2026-12-01');
    for (const when of ['2026-12-01T00:05:01Z', '2026-12-15T12:00:00Z', '2026-12-31T23:59:59Z']) {
      const result = await runMonthlyAccrual(at(when), sql);
      expect(result).toMatchObject({ period: '2026-12-01', accrued: false, balancesUpdated: 0 });
    }
    expect(await snapshot()).toEqual(before);
    expect(await ledger('2026-12-01')).toEqual(runBefore);
  });

  it('accrues again in the next month', async () => {
    const before = await snapshot();
    const result = await runMonthlyAccrual(at('2027-01-01T00:05:00Z'), sql);
    expect(result).toMatchObject({ period: '2027-01-01', accrued: true, balancesUpdated: 22 });
    expect(result.previousPeriodMissing).toBe(false);
    await expectOneAccrual(before, '2027-01-01');
  });

  it('reports a skipped month without catching it up (#38)', async () => {
    const before = await snapshot();
    const result = await runMonthlyAccrual(at('2027-03-10T00:05:00Z'), sql);
    expect(result).toMatchObject({
      period: '2027-03-01',
      accrued: true,
      previousPeriodMissing: true,
    });
    await expectOneAccrual(before, '2027-03-01'); // one month's accrual, not two
    expect(await ledger('2027-02-01')).toBeUndefined();
  });

  it('accrues once when two runs race for the same month', async () => {
    // Make the race real: a third connection blocks writes to the ledger, so both runs start and
    // queue at the same point before either can claim the month. Reads still go through, so a
    // "check, then insert" job would see the month free in both runs and accrue it twice.
    const before = await snapshot();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let signalLocked!: () => void;
    const locked = new Promise<void>((resolve) => (signalLocked = resolve));
    const holder = sql.begin(async (tx) => {
      await tx`lock table accrual_runs in share row exclusive mode`;
      signalLocked();
      await gate;
    });
    await locked;

    const runs = Promise.allSettled([
      runMonthlyAccrual(at('2027-04-01T00:05:00Z'), sql),
      runMonthlyAccrual(at('2027-04-01T00:05:00Z'), sql),
    ]);
    // Wait until both runs are blocked on the lock — then they really overlap. Fail fast if
    // they never get there, and always let go of the lock so the database can be dropped.
    try {
      const deadline = Date.now() + 5_000;
      for (let waiting = 0; waiting < 2;) {
        if (Date.now() > deadline) {
          throw new Error(`Only ${waiting} of 2 runs reached the ledger lock within 5s`);
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
        [{ waiting }] = await sql<[{ waiting: number }]>`
          select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`;
      }
    } finally {
      release();
      await holder;
    }

    const results = await runs;
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
    const accrued = results.map((result) => result.status === 'fulfilled' && result.value.accrued);
    expect(accrued.sort()).toEqual([false, true]);
    await expectOneAccrual(before, '2027-04-01');
  });

  it('is all or nothing: a failed run changes no balance and leaves the month unclaimed', async () => {
    // numeric(6, 2) tops out at 9999.99, so this balance overflows mid-run.
    await sql`
      update leave_balances set balance = 9999.50
      where user_id = ${USER_IDS.liam} and leave_type_id = ${LEAVE_TYPE_IDS.vacation}`;
    const before = await snapshot();
    await expect(runMonthlyAccrual(at('2027-05-01T00:05:00Z'), sql)).rejects.toThrow(/overflow/);
    expect(await snapshot()).toEqual(before);
    expect(await ledger('2027-05-01')).toBeUndefined();

    // Once fixed, the next run claims the month and accrues it.
    await sql`
      update leave_balances set balance = 10
      where user_id = ${USER_IDS.liam} and leave_type_id = ${LEAVE_TYPE_IDS.vacation}`;
    const fixed = await snapshot();
    expect((await runMonthlyAccrual(at('2027-05-02T00:05:00Z'), sql)).accrued).toBe(true);
    await expectOneAccrual(fixed, '2027-05-01');
  });
});

describe('the first run on an empty ledger', () => {
  let empty: TestDatabase;

  beforeAll(async () => {
    empty = await createTestDatabase();
  }, 60_000);

  afterAll(async () => {
    await empty?.drop();
  });

  it('claims its month and reports no missed month — there was nothing before it', async () => {
    const result = await runMonthlyAccrual(at('2026-12-01T00:05:00Z'), empty.sql);
    expect(result).toEqual({
      period: '2026-12-01',
      accrued: true,
      balancesUpdated: 0,
      previousPeriodMissing: false,
    });
  });
});
