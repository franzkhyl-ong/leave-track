import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError, type ErrorCode } from '@/lib/api/errors';
import { runMonthlyAccrual } from '@/lib/data/accrual';
import { submitLeaveRequest } from '@/lib/data/leave-requests';
import { getPolicyTable } from '@/lib/data/policies';
import { createSession, findSession, findUserByEmail } from '@/lib/data/sessions';
import { applyStaffImport, previewStaffImport } from '@/lib/data/staff-import';
import { decideLeaveRequest, getTeamRequests, getTeamSummary } from '@/lib/data/team';
import { listEmployees } from '@/lib/data/users';
import { LEAVE_TYPE_IDS, USER_IDS, users } from '@/lib/mock/fixtures';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-020 — the staff import against real Postgres, starting from the seeded org (10 people,
 * one HR admin). The tests run in order: each starts from the staff list the previous one left.
 */

let db: TestDatabase;
let sql: postgres.Sql;

const PRIYA = USER_IDS.priya; // the HR admin running every import
const HEADER = 'name,email,role,manager_email';
const emailOf = new Map(users.map((user) => [user.id, user.email]));

/** The seeded org as a staff file, plus a second HR admin (two are required, #26). */
function seededLines() {
  return [
    ...users.map(
      (user) =>
        `${user.name},${user.email},${user.role},${user.managerId ? emailOf.get(user.managerId) : ''}`,
    ),
    'Hugo Hale,hugo.hale@example.com,hr_admin,',
  ];
}
const file = (lines: string[]) => [HEADER, ...lines].join('\n');
const withMayaUnderSofia = () =>
  seededLines().map((line) =>
    line.startsWith('Maya Santos,')
      ? line.replace(/,[^,]*$/, `,${emailOf.get(USER_IDS.sofia)}`)
      : line,
  );

async function staffSnapshot() {
  return sql`
    select u.email, u.name, u.role, m.email as manager, u.deactivated_at as left
    from users u left join users m on m.id = u.manager_id order by u.email`;
}
const importCount = async () =>
  (await sql<[{ n: number }]>`select count(*)::int as n from staff_imports`)[0].n;

async function importFile(text: string) {
  const preview = await previewStaffImport(text, PRIYA, sql);
  if (!preview.valid) throw new Error(`Invalid: ${JSON.stringify(preview)}`);
  return { preview, result: await applyStaffImport(text, preview.fingerprint, PRIYA, sql) };
}

async function expectAppError(promise: Promise<unknown>, code: ErrorCode) {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

beforeAll(async () => {
  db = await createTestDatabase({ max: 4 });
  sql = db.sql;
  await db.applySeed();
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

describe('staff import', () => {
  it('previews without writing anything', async () => {
    const before = await staffSnapshot();
    const preview = await previewStaffImport(file(seededLines()), PRIYA, sql);
    expect(preview).toMatchObject({
      valid: true,
      added: [{ name: 'Hugo Hale', email: 'hugo.hale@example.com' }],
      updated: [],
      reactivated: [],
      leaving: [],
      unchanged: 10,
    });
    expect(await staffSnapshot()).toEqual(before);
    expect(await importCount()).toBe(0);
  });

  it('AC1: adds people and their manager links in one go, new managers included', async () => {
    const lines = [
      ...seededLines(),
      'Nia New Manager,nia@example.com,manager,',
      'Otto New,otto@example.com,employee,nia@example.com',
    ];
    const { result } = await importFile(file(lines));
    expect(result).toEqual({ added: 3, updated: 0, reactivated: 0, deactivated: 0 });

    const [otto] = await sql`
      select m.email as manager from users u join users m on m.id = u.manager_id
      where u.email = 'otto@example.com'`;
    expect(otto?.manager).toBe('nia@example.com');

    // New people start on the default policies; nobody else's change.
    const policies = await sql<{ email: string; type: string; rate: string }[]>`
      select u.email, t.name as type, p.accrual_per_month::text as rate
      from leave_policies p join users u on u.id = p.user_id join leave_types t on t.id = p.leave_type_id
      where u.email in ('otto@example.com', 'nia@example.com', 'hugo.hale@example.com')
      order by u.email, t.name`;
    expect(policies).toHaveLength(6);
    expect(new Set(policies.map((p) => `${p.type} ${p.rate}`))).toEqual(
      new Set(['Sick 0.83', 'Vacation 1.25']),
    );
    // CTO is earned as credits, never given a monthly rate (TASK-045 AC2).
    expect(policies.some((p) => p.type === 'CTO')).toBe(false);

    const [record] = await sql`
      select imported_by, added, updated, reactivated, deactivated, file_sha256 from staff_imports`;
    expect(record).toMatchObject({ imported_by: PRIYA, added: 3, updated: 0, deactivated: 0 });
    expect(record?.file_sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('AC3: importing the same file again changes nothing', async () => {
    const lines = [
      ...seededLines(),
      'Nia New Manager,nia@example.com,manager,',
      'Otto New,otto@example.com,employee,nia@example.com',
    ];
    const before = await staffSnapshot();
    const { preview, result } = await importFile(file(lines));
    expect(preview).toMatchObject({
      added: [],
      updated: [],
      reactivated: [],
      leaving: [],
      unchanged: 13,
    });
    expect(result).toEqual({ added: 0, updated: 0, reactivated: 0, deactivated: 0 });
    expect(await staffSnapshot()).toEqual(before);
  });

  it('AC2: an invalid file writes nothing — whatever fingerprint is sent', async () => {
    const before = await staffSnapshot();
    const imports = await importCount();
    const bad = file([...seededLines(), 'Ghosted,g@example.com,employee,nobody@example.com']);
    const preview = await previewStaffImport(bad, PRIYA, sql);
    expect(preview).toMatchObject({
      valid: false,
      rowErrors: [{ line: 13, column: 'manager_email' }],
    });
    await expectAppError(applyStaffImport(bad, 'f'.repeat(64), PRIYA, sql), 'VALIDATION_ERROR');
    expect(await staffSnapshot()).toEqual(before);
    expect(await importCount()).toBe(imports);
  });

  it('reports every problem in the file at once, not one per upload', async () => {
    const bad = file([
      'Priya Raman,priya.raman@example.com,hr_admin,',
      'Daniel Okafor,daniel.okafor@example.com,manager,',
      'Maya Santos,maya.santos@example.com,boss,ghost@example.com', // bad role + unknown manager
      ',blank@example.com,employee,', // no name
      'Ann,ann@example.com,manager,bob@example.com', // a loop…
      'Bob,bob@example.com,manager,ann@example.com',
      'Cal,cal@example.com,employee,maya.santos@example.com', // reports to the bad-role row
    ]);
    const preview = await previewStaffImport(bad, PRIYA, sql);
    if (preview.valid) throw new Error('expected an invalid preview');
    expect(preview.rowErrors.map((e) => `${e.line} ${e.column}`)).toEqual([
      '4 role',
      '4 manager_email',
      '5 name',
      '6 manager_email',
      '7 manager_email',
    ]);
    // The HR-admin count waits until every role can be read (row 4's could have been one);
    // tests/staff-import.test.ts covers it on its own.
    expect(preview.fileErrors).toEqual([]);
  });

  it('re-points managers, so requests move to the new approver’s queue', async () => {
    const { request } = await submitLeaveRequest(
      USER_IDS.maya,
      {
        leaveTypeId: LEAVE_TYPE_IDS.vacation,
        startDate: '2028-06-05',
        endDate: '2028-06-05',
        startHalfDay: false,
        endHalfDay: false,
        reason: 'Moving teams',
      },
      sql,
    );
    const lines = withMayaUnderSofia();
    const { result } = await importFile(file(lines));
    expect(result.updated).toBe(1);
    const queue = async (id: string) =>
      (await getTeamRequests({ id, role: 'manager' }, 'pending', sql)).map((r) => r.id);
    expect(await queue(USER_IDS.sofia)).toContain(request.id);
    expect(await queue(USER_IDS.daniel)).not.toContain(request.id);
  });

  it('marks a leaver: no sign-in, no accrual, off current-staff lists — history kept (#44)', async () => {
    // Liam has a session and a pending request before he leaves.
    const { token } = await createSession(USER_IDS.liam, sql);
    const { request } = await submitLeaveRequest(
      USER_IDS.liam,
      {
        leaveTypeId: LEAVE_TYPE_IDS.vacation,
        startDate: '2028-07-03',
        endDate: '2028-07-03',
        startHalfDay: false,
        endHalfDay: false,
        reason: 'Before leaving',
      },
      sql,
    );
    const reportsBefore = (
      await getTeamSummary(USER_IDS.daniel, { from: '2028-01-01', to: '2028-01-07' }, sql)
    ).reportCount;
    // The staff list as the previous test left it (Maya under Sofia), without Liam.
    const lines = withMayaUnderSofia().filter((line) => !line.startsWith('Liam Chen,'));
    const { preview, result } = await importFile(file(lines));
    expect(preview).toMatchObject({ leaving: [{ email: 'liam.chen@example.com' }] });
    expect(result.deactivated).toBe(1);

    expect(await findSession(token, sql)).toBeNull();
    expect(await findUserByEmail('liam.chen@example.com', sql)).toBeNull();
    const [revoked] = await sql`
      select count(*)::int as n from sessions where user_id = ${USER_IDS.liam} and revoked_at is null`;
    expect(revoked?.n).toBe(0);

    // Even a session that was never revoked (made after he left) gets nothing: the lookup
    // itself refuses leavers, not just the import's revocation (#44).
    const { token: afterLeaving } = await createSession(USER_IDS.liam, sql);
    expect(await findSession(afterLeaving, sql)).toBeNull();
    const policyEmails = (await getPolicyTable(sql)).rows.map((row) => row.user.email);
    expect(policyEmails).not.toContain('liam.chen@example.com');
    const reportsAfter = (
      await getTeamSummary(USER_IDS.daniel, { from: '2028-01-01', to: '2028-01-07' }, sql)
    ).reportCount;
    expect(reportsAfter).toBe(reportsBefore - 1);

    // History stays: in the audit filter (marked as left) and in the approver's queue.
    expect((await listEmployees(sql)).find((e) => e.id === USER_IDS.liam)).toMatchObject({
      left: true,
    });
    const queued = (
      await getTeamRequests({ id: USER_IDS.daniel, role: 'manager' }, 'pending', sql)
    ).find((r) => r.id === request.id);
    expect(queued?.requester.left).toBe(true);

    // No accrual for a leaver.
    const balance = async (userId: string) =>
      (
        await sql<[{ b: string }]>`
          select balance::text as b from leave_balances
          where user_id = ${userId} and leave_type_id = ${LEAVE_TYPE_IDS.vacation}`
      )[0].b;
    const [liamBefore, aishaBefore] = [await balance(USER_IDS.liam), await balance(USER_IDS.aisha)];
    await runMonthlyAccrual({ at: new Date('2026-12-01T00:05:00Z') }, sql);
    expect(await balance(USER_IDS.liam)).toBe(liamBefore);
    expect(Number(await balance(USER_IDS.aisha))).toBe(Number(aishaBefore) + 1.25);
  });

  it('brings a returner back: they can sign in again', async () => {
    const { preview, result } = await importFile(file(seededLines()));
    expect(preview).toMatchObject({ reactivated: [{ email: 'liam.chen@example.com' }] });
    expect(result.reactivated).toBe(1);
    expect((await findUserByEmail('liam.chen@example.com', sql))?.id).toBe(USER_IDS.liam);
  });

  it('refuses a preview that is out of date: staff changed in between (409)', async () => {
    const text = file(seededLines().filter((line) => !line.startsWith('Aisha Bello,')));
    const preview = await previewStaffImport(text, PRIYA, sql);
    if (!preview.valid) throw new Error('expected a valid preview');
    await sql`update users set name = 'Tomás Rivera-Ortiz' where id = ${USER_IDS.tomas}`;
    const before = await staffSnapshot();
    await expectAppError(applyStaffImport(text, preview.fingerprint, PRIYA, sql), 'CONFLICT');
    expect(await staffSnapshot()).toEqual(before);
  });

  it('runs two imports one after the other — the second finds its preview out of date', async () => {
    // Make the race real: a third connection holds the import lock, so both start and queue.
    const text = file([...seededLines(), 'Pia Parallel,pia@example.com,employee,']);
    const preview = await previewStaffImport(text, PRIYA, sql);
    if (!preview.valid) throw new Error('expected a valid preview');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let signalLocked!: () => void;
    const locked = new Promise<void>((resolve) => (signalLocked = resolve));
    const holder = sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtextextended('staff-import', 0))`;
      signalLocked();
      await gate;
    });
    await locked;
    const runs = Promise.allSettled([
      applyStaffImport(text, preview.fingerprint, PRIYA, sql),
      applyStaffImport(text, preview.fingerprint, PRIYA, sql),
    ]);
    try {
      const deadline = Date.now() + 5_000;
      for (let waiting = 0; waiting < 2;) {
        if (Date.now() > deadline) throw new Error(`Only ${waiting} of 2 imports reached the lock`);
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
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((rejected.reason as AppError).code).toBe('CONFLICT');
    const [{ n }] = await sql<
      [{ n: number }]
    >`select count(*)::int as n from users where email = 'pia@example.com'`;
    expect(n).toBe(1);
  });

  it('sends a leaver to HR when their manager leaves too — no request is stranded (code review)', async () => {
    // Liam has a pending request; he and his manager Daniel both leave in the same file.
    const { request } = await submitLeaveRequest(
      USER_IDS.liam,
      {
        leaveTypeId: LEAVE_TYPE_IDS.vacation,
        startDate: '2028-08-07',
        endDate: '2028-08-07',
        startHalfDay: false,
        endHalfDay: false,
        reason: 'Last week',
      },
      sql,
    );
    const sofia = emailOf.get(USER_IDS.sofia)!;
    const lines = [...seededLines(), 'Pia Parallel,pia@example.com,employee,']
      .filter((line) => !line.startsWith('Daniel Okafor,') && !line.startsWith('Liam Chen,'))
      .map((line) => line.replace(/,daniel\.okafor@example\.com$/, `,${sofia}`));
    const { result } = await importFile(file(lines));
    expect(result.deactivated).toBe(2);

    const [liam] = await sql`select manager_id from users where id = ${USER_IDS.liam}`;
    expect(liam?.manager_id).toBeNull();
    const priya = { id: PRIYA, role: 'hr_admin' } as const;
    const hrQueue = (await getTeamRequests(priya, 'pending', sql)).map((r) => r.id);
    expect(hrQueue).toContain(request.id);
    // …and HR can decide it (the guard_decision trigger accepts HR for no-manager requesters).
    await decideLeaveRequest(priya, request.id, { decision: 'reject', reason: 'Has left' }, sql);
  });
});
