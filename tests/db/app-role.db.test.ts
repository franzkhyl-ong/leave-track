import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMonthlyAccrual } from '@/lib/data/accrual';
import { getBalanceSummaries } from '@/lib/data/leave-balances';
import { submitLeaveRequest } from '@/lib/data/leave-requests';
import { getPolicyTable } from '@/lib/data/policies';
import { pruneStaleRows } from '@/lib/data/prune';
import { claimAttempt, createSession, findSession, revokeSession } from '@/lib/data/sessions';
import { applyStaffImport, previewStaffImport } from '@/lib/data/staff-import';
import { decideLeaveRequest } from '@/lib/data/team';
import { LEAVE_TYPE_IDS, USER_IDS, users } from '@/lib/mock/fixtures';
import { claimApiRequest } from '@/lib/data/rate-limits';
import {
  APP_ROLE,
  appRoleUrl,
  createTestDatabase,
  enableAppRoleLogin,
  TEST_APP_ROLE_PASSWORD,
  type TestDatabase,
} from '../support/test-db';

/**
 * TASK-021 AC3 — the app's own database role (ADR-LeaveTrack-E004). It can't switch off any
 * guard — no deletes of retained rows, no truncate, no disabling triggers, no replication mode —
 * and yet every real app path works under it. `app` connects as the role, like production.
 */

let db: TestDatabase;
let app: postgres.Sql;

beforeAll(async () => {
  db = await createTestDatabase();
  await db.applySeed();
  await enableAppRoleLogin(TEST_APP_ROLE_PASSWORD);
  app = postgres(appRoleUrl(db.name, TEST_APP_ROLE_PASSWORD), {
    max: 2,
    onnotice: () => undefined,
  });
}, 60_000);

afterAll(async () => {
  await app?.end({ timeout: 5 });
  await db?.drop();
});

describe('the role', () => {
  it('is no superuser, can’t create roles or databases, owns nothing, and bypasses RLS', async () => {
    const [role] = await db.sql`
      select rolsuper, rolcreaterole, rolcreatedb, rolbypassrls, rolreplication
      from pg_roles where rolname = ${APP_ROLE}`;
    expect(role).toEqual({
      rolsuper: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolbypassrls: true,
      rolreplication: false,
    });
    const [{ owned }] = await db.sql<[{ owned: number }]>`
      select count(*)::int as owned from pg_class c join pg_roles r on r.oid = c.relowner
      where r.rolname = ${APP_ROLE}`;
    expect(owned).toBe(0);
  });

  it('has exactly the planned grants — on every table, so a new one can’t be forgotten', async () => {
    const grants = await db.sql<{ table: string; privileges: string }[]>`
      select table_name as table, string_agg(privilege_type, ',' order by privilege_type) as privileges
      from information_schema.role_table_grants
      where grantee = ${APP_ROLE} and table_schema = 'public'
      group by table_name order by table_name`;
    const tables = await db.sql<{ table: string }[]>`
      select table_name as table from information_schema.tables
      where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`;
    const matrix = Object.fromEntries(grants.map((row) => [row.table, row.privileges]));
    expect(Object.keys(matrix)).toEqual(tables.map((row) => row.table));
    expect(matrix).toEqual({
      accrual_runs: 'INSERT,SELECT,UPDATE',
      // Counters, pruned (TASK-031) — not a decision record (TASK-027).
      api_rate_limits: 'DELETE,INSERT,SELECT,UPDATE',
      audit_log: 'SELECT', // + column-level INSERT, below
      // CTO claims (TASK-047): + column-level INSERT and UPDATE, below; never DELETE.
      cto_claims: 'SELECT',
      // CTO credits are a permanent record (TASK-045): + column-level INSERT, below (TASK-046).
      cto_credits: 'SELECT',
      leave_balances: 'INSERT,SELECT,UPDATE',
      leave_policies: 'INSERT,SELECT,UPDATE',
      leave_requests: 'SELECT,UPDATE', // + column-level INSERT, below
      leave_types: 'SELECT',
      policy_changes: 'SELECT', // + column-level INSERT, below (TASK-022)
      sessions: 'DELETE,INSERT,SELECT,UPDATE',
      sign_in_attempts: 'DELETE,INSERT,SELECT,UPDATE',
      staff_imports: 'SELECT', // + column-level INSERT, below
      users: 'INSERT,SELECT,UPDATE',
    });
  });
});

describe('column-level inserts (code review): new rows carry only what the app should set', () => {
  it('may insert exactly these columns', async () => {
    const columns = await db.sql<{ table: string; columns: string }[]>`
      select table_name as table, string_agg(column_name, ',' order by column_name) as columns
      from information_schema.column_privileges
      where grantee = ${APP_ROLE} and table_schema = 'public' and privilege_type = 'INSERT'
        and table_name in (
          'leave_requests', 'audit_log', 'staff_imports', 'policy_changes', 'cto_credits',
          'cto_claims'
        )
      group by table_name order by table_name`;
    expect(Object.fromEntries(columns.map((row) => [row.table, row.columns]))).toEqual({
      audit_log: 'action,actor_id,leave_request_id',
      cto_claims: 'days,reason,user_id,worked_on',
      // claim_id from TASK-047's approvals; never the generated expiry.
      cto_credits: 'claim_id,days,granted_by,reason,user_id,worked_on',
      leave_requests:
        'end_date,end_half_day,leave_type_id,reason,start_date,start_half_day,user_id',
      policy_changes: 'changed_by,leave_type_id,new_rate,old_rate,source,user_id',
      staff_imports: 'added,deactivated,file_sha256,imported_by,reactivated,updated',
    });
  });

  it('can’t insert a request that is already decided', async () => {
    await expect(
      app`
        insert into leave_requests (user_id, leave_type_id, start_date, end_date, reason, status,
                                    decided_by, decided_at)
        values (${USER_IDS.maya}, ${LEAVE_TYPE_IDS.vacation}, '2028-10-02', '2028-10-02', 'x',
                'approved', ${USER_IDS.maya}, now())`,
    ).rejects.toThrow(/permission denied/);
  });

  it('can’t backdate an audit row or an import record', async () => {
    const [request] = await db.sql<[{ id: string }]>`select id from leave_requests limit 1`;
    await expect(
      app`
        insert into audit_log (leave_request_id, actor_id, action, occurred_at)
        values (${request.id}, ${USER_IDS.priya}, 'approved', '2020-01-01')`,
    ).rejects.toThrow(/permission denied/);
    await expect(
      app`
        insert into staff_imports (imported_by, file_sha256, added, updated, reactivated,
                                   deactivated, imported_at)
        values (${USER_IDS.priya}, ${'c'.repeat(64)}, 0, 0, 0, 0, '2020-01-01')`,
    ).rejects.toThrow(/permission denied/);
  });
});

describe('TASK-021 AC3 — it can’t switch off a guard', () => {
  it.each([
    ['delete a leave request', 'delete from leave_requests'],
    ['delete an audit row', 'delete from audit_log'],
    ['delete a person', 'delete from users'],
    ['delete an import record', 'delete from staff_imports'],
    ['truncate a table', 'truncate leave_requests'],
    ['change an audit row', 'update audit_log set action = action'],
    ['change an import record', 'update staff_imports set added = added'],
    ['change a policy-change record', 'update policy_changes set new_rate = new_rate'],
    ['delete a policy-change record', 'delete from policy_changes'],
    ['delete a balance', 'delete from leave_balances'],
    ['delete a policy', 'delete from leave_policies'],
    ['delete a leave type', 'delete from leave_types'],
    ['delete an accrual ledger row', 'delete from accrual_runs'],
    ['change a leave type', 'update leave_types set name = name'],
  ])('can’t %s (no privilege)', async (_, statement) => {
    await expect(app.unsafe(statement)).rejects.toThrow(/permission denied/);
  });

  it('can’t disable a trigger or alter a table — it owns none', async () => {
    await expect(app.unsafe('alter table leave_requests disable trigger all')).rejects.toThrow(
      /must be owner/,
    );
    await expect(app.unsafe('alter table audit_log add column x int')).rejects.toThrow(
      /must be owner/,
    );
  });

  it('can’t turn on replication mode, which skips triggers', async () => {
    await expect(app.unsafe('set session_replication_role = replica')).rejects.toThrow(
      /permission denied/,
    );
  });

  it('can’t create tables or roles', async () => {
    await expect(app.unsafe('create table public.side_door (id int)')).rejects.toThrow(
      /permission denied/,
    );
    await expect(app.unsafe('create role side_door')).rejects.toThrow(/permission denied/);
  });

  it('TASK-031 AC2: runs the daily prune — the only tables it may delete from aren’t records (#43)', async () => {
    await db.sql`
      insert into sign_in_attempts (email, kind, succeeded, client_key, attempted_at)
      values ('maya.santos@example.com', 'send', true, 'app-role-prune', now() - interval '2 days')`;
    const result = await pruneStaleRows(app);
    expect(result.signInAttempts).toBeGreaterThanOrEqual(1);
    // The role may delete from exactly these three tables, and nowhere else — asked of Postgres
    // itself, whoever granted it (information_schema only shows grants by enabled roles).
    const deletable = await db.sql<{ table: string }[]>`
      select c.relname as table from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r'
        and has_table_privilege(${APP_ROLE}, c.oid, 'DELETE')
      order by c.relname`;
    expect(deletable.map((row) => row.table)).toEqual([
      'api_rate_limits',
      'sessions',
      'sign_in_attempts',
    ]);
  });
});

describe('every app path works as the role', () => {
  it('sees every row: RLS (no policies) doesn’t hide anything from the app', async () => {
    const [{ count }] = await app<[{ count: number }]>`select count(*)::int as count from users`;
    expect(count).toBe(users.length);
  });

  it('signs in: attempts, session, lookup, sign-out', async () => {
    expect(
      await claimAttempt('maya.santos@example.com', 'send', 'app-role-client', app),
    ).toHaveProperty('attemptId');
    const { token } = await createSession(USER_IDS.maya, app);
    expect((await findSession(token, app))?.user.id).toBe(USER_IDS.maya);
    await revokeSession(token, app);
    expect(await findSession(token, app)).toBeNull();
  });

  it('counts API requests (TASK-027)', async () => {
    await claimApiRequest(USER_IDS.liam, 'submit', app);
    await claimApiRequest(USER_IDS.liam, 'submit', app);
    const [{ count }] = await app<[{ count: number }]>`
      select count from api_rate_limits where user_id = ${USER_IDS.liam} and action = 'submit'`;
    expect(count).toBe(2);
  });

  it('submits and decides a request, writing the balance and the audit row', async () => {
    const { request } = await submitLeaveRequest(
      USER_IDS.maya,
      {
        leaveTypeId: LEAVE_TYPE_IDS.sick,
        startDate: '2028-09-04',
        endDate: '2028-09-04',
        startHalfDay: false,
        endHalfDay: false,
        reason: 'App role',
      },
      app,
    );
    const outcome = await decideLeaveRequest(
      { id: USER_IDS.daniel, role: 'manager' },
      request.id,
      { decision: 'approve' },
      app,
    );
    expect(outcome.status).toBe('approved');
    // Vacation, Sick, Unpaid and CTO — CTO read from cto_credits as the app role (TASK-045).
    expect(await getBalanceSummaries(USER_IDS.maya, app)).toHaveLength(4);
  });

  it('runs the monthly accrual', async () => {
    const result = await runMonthlyAccrual({ at: new Date('2026-12-01T00:05:00Z') }, app);
    expect(result).toMatchObject({ accrued: true, balancesUpdated: 20 });
  });

  it('imports the staff list and reads the policies', async () => {
    const email = new Map(users.map((user) => [user.id, user.email]));
    const text = [
      'name,email,role,manager_email',
      ...users.map(
        (user) =>
          `${user.name},${user.email},${user.role},${user.managerId ? email.get(user.managerId) : ''}`,
      ),
      'Hugo Hale,hugo.hale@example.com,hr_admin,',
    ].join('\n');
    const preview = await previewStaffImport(text, USER_IDS.priya, app);
    if (!preview.valid) throw new Error(JSON.stringify(preview));
    expect(await applyStaffImport(text, preview.fingerprint, USER_IDS.priya, app)).toMatchObject({
      added: 1,
    });
    expect((await getPolicyTable(app)).rows).toHaveLength(users.length + 1);
  });
});
