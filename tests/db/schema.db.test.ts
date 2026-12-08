import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEAVE_TYPE_IDS, leaveRequests, USER_IDS } from '@/lib/mock/fixtures';
import {
  createTestDatabase,
  MIGRATIONS_DIR,
  migrationFiles,
  type TestDatabase,
} from '../support/test-db';

/**
 * TASK-010 — schema & migrations, verified against real Postgres.
 * Each run creates a fresh database, applies every migration in order, asserts
 * the acceptance criteria and guard rails, then drops the database.
 *
 * Run: npm run db:test:up && TEST_DATABASE_URL=… npm run test:db  (see README)
 */

let db: TestDatabase;
let sql: postgres.Sql;

const applySeed = () => db.applySeed();

async function rowCounts(): Promise<Record<string, number>> {
  const [counts] = await sql<[Record<string, string>]>`
    select
      (select count(*) from users)          as users,
      (select count(*) from leave_types)    as leave_types,
      (select count(*) from leave_policies) as leave_policies,
      (select count(*) from leave_balances) as leave_balances,
      (select count(*) from leave_requests) as leave_requests,
      (select count(*) from audit_log)      as audit_log,
      (select count(*) from accrual_runs)   as accrual_runs`;
  return Object.fromEntries(Object.entries(counts).map(([key, value]) => [key, Number(value)]));
}

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

describe('AC1 — migrations run clean on an empty database', () => {
  it('applies every migration file in order', async () => {
    expect(migrationFiles.length).toBeGreaterThan(0);
    const [{ count }] = await sql<[{ count: string }]>`
      select count(*) from information_schema.tables where table_schema = 'public'`;
    expect(Number(count)).toBeGreaterThan(0);
  });

  it('seed applies cleanly and is idempotent (second run changes nothing)', async () => {
    await applySeed();
    const first = await rowCounts();
    await applySeed();
    expect(await rowCounts()).toEqual(first);
    expect(first.users).toBe(10);
    expect(first.leave_requests).toBe(leaveRequests.length);
    expect(first.accrual_runs).toBe(1);
  });
});

describe('AC2 — the 6 tables exist with FKs matching the arch doc', () => {
  it('creates exactly the 6 arch-doc tables, plus the accrual ledger, sign-in, import and policy-change tables', async () => {
    const tables = await sql<{ table_name: string }[]>`
      select table_name from information_schema.tables
       where table_schema = 'public' and table_type = 'BASE TABLE'
       order by table_name`;
    expect(tables.map((row) => row.table_name)).toEqual([
      'accrual_runs',
      'api_rate_limits',
      'audit_log',
      'cto_claims', // TASK-047
      'cto_credits', // TASK-045
      'leave_balances',
      'leave_policies',
      'leave_requests',
      'leave_types',
      'policy_changes',
      'sessions',
      'sign_in_attempts',
      'staff_imports',
      'users',
    ]);
  });

  it('has the arch-doc columns (plus documented additions [A1], half days and the ledger)', async () => {
    const expected: Record<string, string[]> = {
      // deactivated_at: 20261129000000_staff_import (TASK-020)
      users: ['id', 'name', 'email', 'role', 'manager_id', 'created_at', 'deactivated_at'],
      // credited: 20261208000200_cto_leave_type (TASK-045)
      leave_types: ['id', 'name', 'tracks_balance', 'credited'],
      // 20261208000600_cto_claims (TASK-047)
      cto_claims: [
        'id',
        'user_id',
        'days',
        'worked_on',
        'reason',
        'status',
        'decided_by',
        'decided_at',
        'decision_reason',
        'cancelled_at',
        'created_at',
      ],
      // 20261208000300_cto_credits (TASK-045)
      cto_credits: [
        'id',
        'user_id',
        'days',
        'worked_on',
        'expires_on',
        'reason',
        'granted_by',
        'claim_id',
        'created_at',
      ],
      leave_policies: ['id', 'user_id', 'leave_type_id', 'accrual_per_month'],
      leave_balances: ['id', 'user_id', 'leave_type_id', 'balance', 'updated_at'],
      leave_requests: [
        'id',
        'user_id',
        'leave_type_id',
        'start_date',
        'end_date',
        'reason',
        'status',
        'decided_by',
        'decided_at',
        'decision_reason',
        'is_deleted',
        'created_at',
        // 20261125000000_leave_request_half_days (TASK-011)
        'start_half_day',
        'end_half_day',
        'days',
        // 20261207000100_cancel_request (TASK-036)
        'cancelled_by',
        'cancelled_at',
      ],
      audit_log: ['id', 'leave_request_id', 'actor_id', 'action', 'occurred_at'],
      // 20261127000000_accrual_runs (TASK-017, ADR-E002)
      accrual_runs: ['period', 'ran_at', 'balances_updated'],
      // 20261128000000_sessions (TASK-019, ADR-E003)
      sessions: ['id', 'token_hash', 'user_id', 'created_at', 'expires_at', 'revoked_at'],
      // + client_key: 20261204000000_abuse_limits (TASK-027)
      sign_in_attempts: ['id', 'email', 'kind', 'succeeded', 'attempted_at', 'client_key'],
      // 20261204000000_abuse_limits (TASK-027)
      api_rate_limits: ['user_id', 'action', 'window_start', 'count'],
      // 20261202000000_policy_changes (TASK-022)
      policy_changes: [
        'id',
        'user_id',
        'leave_type_id',
        'old_rate',
        'new_rate',
        'changed_by',
        'changed_at',
        'source',
      ],
      staff_imports: [
        'id',
        'imported_by',
        'imported_at',
        'file_sha256',
        'added',
        'updated',
        'reactivated',
        'deactivated',
      ],
    };
    const columns = await sql<{ table_name: string; column_name: string }[]>`
      select table_name, column_name from information_schema.columns
       where table_schema = 'public' order by table_name, ordinal_position`;
    const actual: Record<string, string[]> = {};
    for (const { table_name, column_name } of columns) {
      (actual[table_name] ??= []).push(column_name);
    }
    expect(actual).toEqual(expected);
  });

  it('declares exactly the foreign keys in the arch doc (plus sessions, staff imports, policy changes and rate limits)', async () => {
    const fks = await sql<{ fk: string }[]>`
      select kcu.table_name || '.' || kcu.column_name || ' -> ' ||
             ccu.table_name || '.' || ccu.column_name as fk
        from information_schema.table_constraints tc
        join information_schema.key_column_usage kcu
          on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
        join information_schema.constraint_column_usage ccu
          on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
       where tc.constraint_type = 'FOREIGN KEY' and tc.table_schema = 'public'
       order by fk`;
    expect(fks.map((row) => row.fk)).toEqual([
      'api_rate_limits.user_id -> users.id', // TASK-027
      'audit_log.actor_id -> users.id',
      'audit_log.leave_request_id -> leave_requests.id',
      'cto_claims.decided_by -> users.id', // TASK-047
      'cto_claims.user_id -> users.id',
      'cto_credits.claim_id -> cto_claims.id', // TASK-047
      'cto_credits.granted_by -> users.id', // TASK-045
      'cto_credits.user_id -> users.id',
      'leave_balances.leave_type_id -> leave_types.id',
      'leave_balances.user_id -> users.id',
      'leave_policies.leave_type_id -> leave_types.id',
      'leave_policies.user_id -> users.id',
      'leave_requests.cancelled_by -> users.id', // TASK-036
      'leave_requests.decided_by -> users.id',
      'leave_requests.leave_type_id -> leave_types.id',
      'leave_requests.user_id -> users.id',
      'policy_changes.changed_by -> users.id', // TASK-022
      'policy_changes.leave_type_id -> leave_types.id',
      'policy_changes.user_id -> users.id',
      'sessions.user_id -> users.id', // TASK-019
      'staff_imports.imported_by -> users.id', // TASK-020
      'users.manager_id -> users.id',
    ]);
  });

  it('creates the access-path indexes [A3]', async () => {
    const indexes = await sql<{ indexname: string }[]>`
      select indexname from pg_indexes where schemaname = 'public'`;
    expect(indexes.map((row) => row.indexname)).toEqual(
      expect.arrayContaining([
        'users_manager_id_idx',
        'leave_requests_user_id_idx',
        'leave_requests_active_user_status_idx',
        'leave_requests_decided_by_idx',
        'audit_log_leave_request_id_idx',
        'audit_log_actor_occurred_idx',
      ]),
    );
  });

  it('pages My requests from a matching index (TASK-024)', async () => {
    const [index] = await sql<[{ definition: string }?]>`
      select pg_get_indexdef(indexrelid) as definition
      from pg_index where indexrelid = 'public.leave_requests_user_created_idx'::regclass`;
    expect(index?.definition).toBe(
      'CREATE INDEX leave_requests_user_created_idx ON public.leave_requests USING btree (user_id, created_at DESC, id DESC) WHERE (NOT is_deleted)',
    );
  });
});

describe('AC3 — leave_types: the 3 BR-07 types, plus CTO (TASK-045)', () => {
  it('contains Vacation and Sick (accrued), Unpaid (untracked) and CTO (credited)', async () => {
    const types = await sql<
      { id: string; name: string; tracks_balance: boolean; credited: boolean }[]
    >`select id, name, tracks_balance, credited from leave_types order by name`;
    expect(types).toEqual([
      { id: LEAVE_TYPE_IDS.cto, name: 'CTO', tracks_balance: false, credited: true },
      { id: LEAVE_TYPE_IDS.sick, name: 'Sick', tracks_balance: true, credited: false },
      { id: LEAVE_TYPE_IDS.unpaid, name: 'Unpaid', tracks_balance: false, credited: false },
      { id: LEAVE_TYPE_IDS.vacation, name: 'Vacation', tracks_balance: true, credited: false },
    ]);
  });

  it('a type is never both accrued and credited', async () => {
    await expect(
      sql`update leave_types set tracks_balance = true where id = ${LEAVE_TYPE_IDS.cto}`,
    ).rejects.toThrow(/leave_types_one_kind/);
  });

  it('stays at 4 when the reference inserts run again', async () => {
    const migration = readFileSync(join(MIGRATIONS_DIR, migrationFiles[0]!), 'utf8');
    const insert = migration.match(/insert into public\.leave_types[\s\S]*?do nothing;/)?.[0];
    expect(insert).toBeDefined();
    await sql.unsafe(insert!);
    const cto = readFileSync(join(MIGRATIONS_DIR, '20261208000200_cto_leave_type.sql'), 'utf8');
    await sql.unsafe(cto.match(/insert into public\.leave_types[\s\S]*?do nothing;/)![0]);
    const [{ count }] = await sql<[{ count: string }]>`select count(*) from leave_types`;
    expect(Number(count)).toBe(4);
  });
});

describe('AC4 — soft delete only; no hard-delete path', () => {
  const requestId = leaveRequests[0]!.id;

  it('is_deleted is NOT NULL and defaults to false', async () => {
    const [column] = await sql<[{ column_default: string; is_nullable: string }]>`
      select column_default, is_nullable from information_schema.columns
       where table_name = 'leave_requests' and column_name = 'is_deleted'`;
    expect(column).toEqual({ column_default: 'false', is_nullable: 'NO' });

    const [inserted] = await sql<[{ is_deleted: boolean }]>`
      insert into leave_requests (user_id, leave_type_id, start_date, end_date, reason)
      values (${USER_IDS.maya}, ${LEAVE_TYPE_IDS.vacation}, '2027-02-01', '2027-02-02', 'Default check')
      returning is_deleted`;
    expect(inserted.is_deleted).toBe(false);
  });

  it('rejects DELETE on leave_requests', async () => {
    await expect(sql`delete from leave_requests where id = ${requestId}`).rejects.toThrow(
      /Hard delete is not allowed/,
    );
  });

  it('rejects TRUNCATE on leave_requests and audit_log', async () => {
    await expect(sql`truncate leave_requests cascade`).rejects.toThrow(
      /Hard delete is not allowed/,
    );
    await expect(sql`truncate audit_log`).rejects.toThrow(/Hard delete is not allowed/);
  });

  it('keeps audit_log append-only (no UPDATE or DELETE)', async () => {
    await expect(sql`update audit_log set action = 'approved'`).rejects.toThrow(/append-only/);
    await expect(sql`delete from audit_log`).rejects.toThrow(/Hard delete is not allowed/);
  });

  it('allows soft delete and keeps the row', async () => {
    await sql`update leave_requests set is_deleted = true where id = ${requestId}`;
    const [row] = await sql<[{ is_deleted: boolean }]>`
      select is_deleted from leave_requests where id = ${requestId}`;
    expect(row.is_deleted).toBe(true);
    await sql`update leave_requests set is_deleted = false where id = ${requestId}`;
  });
});

describe('guard rails', () => {
  it('enables RLS on every table with no policies [A5]', async () => {
    const tables = await sql<{ relname: string; relrowsecurity: boolean }[]>`
      select relname, relrowsecurity from pg_class
       where relnamespace = 'public'::regnamespace and relkind = 'r'`;
    expect(tables).toHaveLength(14);
    expect(tables.every((table) => table.relrowsecurity)).toBe(true);
    const [{ count }] = await sql<[{ count: string }]>`
      select count(*) from pg_policies where schemaname = 'public'`;
    expect(Number(count)).toBe(0);
  });

  it('rejects an end date before the start date (US-01 AC2 backstop)', async () => {
    await expect(
      sql`insert into leave_requests (user_id, leave_type_id, start_date, end_date, reason)
          values (${USER_IDS.maya}, ${LEAVE_TYPE_IDS.vacation}, '2027-03-10', '2027-03-01', 'Bad range')`,
    ).rejects.toThrow(/leave_requests_date_order/);
  });

  it('requires a reason to reject and decision fields to decide', async () => {
    const pendingId = leaveRequests.find((request) => request.status === 'pending')!.id;
    await expect(
      sql`update leave_requests
             set status = 'rejected', decided_by = ${USER_IDS.daniel}, decided_at = now()
           where id = ${pendingId}`,
    ).rejects.toThrow(/leave_requests_rejection_reason/);
    await expect(
      sql`update leave_requests set status = 'approved' where id = ${pendingId}`,
    ).rejects.toThrow(/leave_requests_decision_consistency/);
  });

  it('rejects self-management and non-lowercase emails', async () => {
    await expect(sql`update users set manager_id = id where id = ${USER_IDS.maya}`).rejects.toThrow(
      /users_not_own_manager/,
    );
    await expect(
      sql`insert into users (name, email) values ('Case Test', 'Case@Example.com')`,
    ).rejects.toThrow(/users_email_lowercase/);
  });

  it('scopes a manager query to direct reports only (US-04 AC1)', async () => {
    const requesters = await sql<{ id: string }[]>`
      select distinct r.user_id as id
        from leave_requests r
        join users u on u.id = r.user_id
       where u.manager_id = ${USER_IDS.daniel}
         and not r.is_deleted`;
    const ids = requesters.map((row) => row.id).sort();
    expect(ids).toEqual(
      [USER_IDS.maya, USER_IDS.liam, USER_IDS.aisha, USER_IDS.tomas, USER_IDS.hannah].sort(),
    );
    expect(ids).not.toContain(USER_IDS.noah);
  });
});

describe('decision guards — 20261126000000_decision_guards (TASK-014, R4)', () => {
  const newRequest = async (userId: string, date: string) => {
    const [row] = await sql<[{ id: string }]>`
      insert into leave_requests (user_id, leave_type_id, start_date, end_date, reason)
      values (${userId}, ${LEAVE_TYPE_IDS.vacation}, ${date}, ${date}, 'R4 guard test')
      returning id`;
    return row.id;
  };
  const decide = (id: string, deciderId: string, status: 'approved' | 'rejected' = 'approved') =>
    sql`update leave_requests
           set status = ${status}, decided_by = ${deciderId}, decided_at = now(),
               decision_reason = ${status === 'rejected' ? 'R4 test reason' : null}
         where id = ${id}`;

  it('refuses a decision by the requester themselves', async () => {
    const id = await newRequest(USER_IDS.maya, '2027-09-01');
    await expect(decide(id, USER_IDS.maya)).rejects.toThrow(/decides their own/);
  });

  it('refuses a decider who is not the requester’s manager (or HR for no-manager)', async () => {
    const mayas = await newRequest(USER_IDS.maya, '2027-09-02');
    await expect(decide(mayas, USER_IDS.sofia)).rejects.toThrow(/may not decide/); // other team
    await expect(decide(mayas, USER_IDS.priya)).rejects.toThrow(/may not decide/); // HR, has manager
    const daniels = await newRequest(USER_IDS.daniel, '2027-09-03');
    await expect(decide(daniels, USER_IDS.sofia)).rejects.toThrow(/may not decide/); // not HR
  });

  it('allows the manager, and HR for someone with no manager', async () => {
    await decide(await newRequest(USER_IDS.maya, '2027-09-06'), USER_IDS.daniel);
    await decide(await newRequest(USER_IDS.daniel, '2027-09-07'), USER_IDS.priya, 'rejected');
  });

  it('makes decisions final: no change of status, decider, time or reason', async () => {
    const id = await newRequest(USER_IDS.maya, '2027-09-08');
    await decide(id, USER_IDS.daniel);
    const final = /decisions are final/;
    await expect(
      sql`update leave_requests set status = 'rejected', decision_reason = 'Changed my mind'
           where id = ${id}`,
    ).rejects.toThrow(final);
    await expect(
      sql`update leave_requests set status = 'pending', decided_by = null, decided_at = null
           where id = ${id}`,
    ).rejects.toThrow(final);
    await expect(
      sql`update leave_requests set decided_by = ${USER_IDS.sofia} where id = ${id}`,
    ).rejects.toThrow(final);
    await expect(
      sql`update leave_requests set decided_at = now() - interval '1 day' where id = ${id}`,
    ).rejects.toThrow(final);
    await expect(
      sql`update leave_requests set decision_reason = 'Backdated note' where id = ${id}`,
    ).rejects.toThrow(final);
  });

  it('still allows soft delete of a decided request (BR-04)', async () => {
    const id = await newRequest(USER_IDS.maya, '2027-09-09');
    await decide(id, USER_IDS.daniel);
    await sql`update leave_requests set is_deleted = true where id = ${id}`;
    const [row] = await sql<[{ status: string; isDeleted: boolean }]>`
      select status, is_deleted as "isDeleted" from leave_requests where id = ${id}`;
    expect(row).toEqual({ status: 'approved', isDeleted: true });
  });

  it('lets leave_balances.updated_at be null (never accrued)', async () => {
    const [column] = await sql<[{ is_nullable: string }]>`
      select is_nullable from information_schema.columns
       where table_schema = 'public' and table_name = 'leave_balances'
         and column_name = 'updated_at'`;
    expect(column.is_nullable).toBe('YES');
  });
});

describe('accrual ledger — 20261127000000_accrual_runs (TASK-017, ADR-E002)', () => {
  it('has the period primary key, run time and count', async () => {
    const columns = await sql<{ column_name: string; data_type: string; is_nullable: string }[]>`
      select column_name, data_type, is_nullable from information_schema.columns
       where table_schema = 'public' and table_name = 'accrual_runs'
       order by ordinal_position`;
    expect(columns).toEqual([
      { column_name: 'period', data_type: 'date', is_nullable: 'NO' },
      { column_name: 'ran_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
      { column_name: 'balances_updated', data_type: 'integer', is_nullable: 'NO' },
    ]);
    const [key] = await sql<[{ columns: string }]>`
      select string_agg(a.attname, ',') as columns
        from pg_index i
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
       where i.indrelid = 'public.accrual_runs'::regclass and i.indisprimary`;
    expect(key.columns).toBe('period');
  });

  it('accepts only the first day of a month, once, with a non-negative count', async () => {
    await expect(sql`insert into accrual_runs (period) values ('2030-01-15')`).rejects.toThrow(
      /accrual_runs_period_first_of_month/,
    );
    await expect(
      sql`insert into accrual_runs (period, balances_updated) values ('2030-01-01', -1)`,
    ).rejects.toThrow(/check constraint/);
    await sql`insert into accrual_runs (period) values ('2030-01-01')`;
    await expect(sql`insert into accrual_runs (period) values ('2030-01-01')`).rejects.toThrow(
      /duplicate key/,
    );
  });

  it('keeps every run: DELETE and TRUNCATE are rejected', async () => {
    await sql`insert into accrual_runs (period) values ('2030-02-01') on conflict do nothing`;
    await expect(sql`delete from accrual_runs where period = '2030-02-01'`).rejects.toThrow(
      /Hard delete is not allowed/,
    );
    await expect(sql`truncate accrual_runs`).rejects.toThrow(/Hard delete is not allowed/);
  });
});

describe('balance type guard — 20261127100000_balance_type_guard (TASK-018, US-08)', () => {
  it('rejects a balance row for a type that doesn’t track one (Unpaid)', async () => {
    await expect(
      sql`
        insert into leave_balances (user_id, leave_type_id, balance)
        values (${USER_IDS.maya}, ${LEAVE_TYPE_IDS.unpaid}, 0)`,
    ).rejects.toThrow(/Unpaid doesn't track a balance/);
  });

  it('rejects the same through an upsert, the way decisions and accrual write', async () => {
    await expect(
      sql`
        insert into leave_balances (user_id, leave_type_id, balance)
        values (${USER_IDS.maya}, ${LEAVE_TYPE_IDS.unpaid}, -1)
        on conflict (user_id, leave_type_id) do update
          set balance = leave_balances.balance + excluded.balance`,
    ).rejects.toThrow(/Unpaid doesn't track a balance/);
  });

  it('rejects moving an existing balance to Unpaid', async () => {
    await expect(
      sql`
        update leave_balances set leave_type_id = ${LEAVE_TYPE_IDS.unpaid}
        where user_id = ${USER_IDS.liam} and leave_type_id = ${LEAVE_TYPE_IDS.sick}`,
    ).rejects.toThrow(/Unpaid doesn't track a balance/);
  });

  it('still lets tracked balances change, and still allows an Unpaid policy', async () => {
    const [row] = await sql<[{ balance: string }]>`
      update leave_balances set balance = balance + 1
      where user_id = ${USER_IDS.liam} and leave_type_id = ${LEAVE_TYPE_IDS.sick}
      returning balance::text`;
    expect(row).toBeDefined();
    await sql`
      insert into leave_policies (user_id, leave_type_id, accrual_per_month)
      values (${USER_IDS.liam}, ${LEAVE_TYPE_IDS.unpaid}, 0)
      on conflict (user_id, leave_type_id) do nothing`;
    const [{ count }] = await sql<[{ count: number }]>`
      select count(*)::int from leave_balances where leave_type_id = ${LEAVE_TYPE_IDS.unpaid}`;
    expect(count).toBe(0);
  });
});

describe('abuse limits — 20261204000000_abuse_limits (TASK-027)', () => {
  it('keys sign-in attempts by client, indexed for the per-client count', async () => {
    const [index] = await sql<[{ definition: string }?]>`
      select pg_get_indexdef('public.sign_in_attempts_client_idx'::regclass) as definition`;
    expect(index?.definition).toMatch(/\(client_key, kind, attempted_at\)/);
    const [column] = await sql<[{ column_default: string; is_nullable: string }]>`
      select column_default, is_nullable from information_schema.columns
      where table_name = 'sign_in_attempts' and column_name = 'client_key'`;
    expect(column).toEqual({ column_default: "'unknown'::text", is_nullable: 'NO' });
  });

  it('counts API requests per user, action and window — two actions, positive counts only', async () => {
    const window = new Date('2026-12-06T10:00:00Z');
    await sql`insert into api_rate_limits (user_id, action, window_start, count)
              values (${USER_IDS.maya}, 'submit', ${window}, 1)`;
    await expect(
      sql`insert into api_rate_limits (user_id, action, window_start, count)
          values (${USER_IDS.maya}, 'submit', ${window}, 1)`,
    ).rejects.toThrow(/duplicate key/);
    await expect(
      sql`insert into api_rate_limits (user_id, action, window_start, count)
          values (${USER_IDS.maya}, 'delete-everything', ${window}, 1)`,
    ).rejects.toThrow(/check constraint/);
    await expect(
      sql`insert into api_rate_limits (user_id, action, window_start, count)
          values (${USER_IDS.maya}, 'decide', ${window}, 0)`,
    ).rejects.toThrow(/check constraint/);
    await expect(
      sql`insert into api_rate_limits (user_id, action, window_start, count)
          values ('00000000-0000-4000-8000-00000000dead', 'decide', ${window}, 1)`,
    ).rejects.toThrow(/foreign key/);
  });
});

describe('sign-in tables — 20261128000000_sessions (TASK-019, ADR-E003)', () => {
  it('stores a 32-byte token hash, once, for a real user, expiring after it starts', async () => {
    const hash = Buffer.alloc(32, 7);
    await expect(
      sql`insert into sessions (token_hash, user_id, expires_at)
          values (${Buffer.alloc(16)}, ${USER_IDS.maya}, now() + interval '1 hour')`,
    ).rejects.toThrow(/check constraint/);
    await expect(
      sql`insert into sessions (token_hash, user_id, expires_at)
          values (${hash}, ${USER_IDS.maya}, now() - interval '1 hour')`,
    ).rejects.toThrow(/sessions_expiry_after_creation/);
    await expect(
      sql`insert into sessions (token_hash, user_id, expires_at)
          values (${hash}, '00000000-0000-4000-8000-00000000dead', now() + interval '1 hour')`,
    ).rejects.toThrow(/foreign key/);
    await sql`insert into sessions (token_hash, user_id, expires_at)
              values (${hash}, ${USER_IDS.maya}, now() + interval '1 hour')`;
    await expect(
      sql`insert into sessions (token_hash, user_id, expires_at)
          values (${hash}, ${USER_IDS.liam}, now() + interval '1 hour')`,
    ).rejects.toThrow(/duplicate key/);
  });

  it('keeps attempts lower-case and to the two kinds', async () => {
    await expect(
      sql`insert into sign_in_attempts (email, kind, succeeded) values ('A@example.com', 'send', true)`,
    ).rejects.toThrow(/check constraint/);
    await expect(
      sql`insert into sign_in_attempts (email, kind, succeeded) values ('a@example.com', 'login', true)`,
    ).rejects.toThrow(/check constraint/);
  });
});

describe('staff import — 20261129000000_staff_import (TASK-020)', () => {
  it('marks leavers with a nullable deactivated_at — everyone starts as current staff', async () => {
    const [column] = await sql<[{ is_nullable: string; data_type: string }]>`
      select is_nullable, data_type from information_schema.columns
       where table_schema = 'public' and table_name = 'users' and column_name = 'deactivated_at'`;
    expect(column).toEqual({ is_nullable: 'YES', data_type: 'timestamp with time zone' });
    const [{ n }] = await sql<[{ n: number }]>`
      select count(*)::int as n from users where deactivated_at is not null`;
    expect(n).toBe(0);
  });

  it('keeps every import: a real SHA-256, no negative counts, no DELETE or TRUNCATE', async () => {
    await expect(
      sql`insert into staff_imports (imported_by, file_sha256, added, updated, reactivated, deactivated)
          values (${USER_IDS.priya}, 'not-a-hash', 0, 0, 0, 0)`,
    ).rejects.toThrow(/check constraint/);
    await expect(
      sql`insert into staff_imports (imported_by, file_sha256, added, updated, reactivated, deactivated)
          values (${USER_IDS.priya}, ${'a'.repeat(64)}, -1, 0, 0, 0)`,
    ).rejects.toThrow(/check constraint/);
    await sql`insert into staff_imports (imported_by, file_sha256, added, updated, reactivated, deactivated)
              values (${USER_IDS.priya}, ${'b'.repeat(64)}, 1, 0, 0, 0)`;
    await expect(sql`delete from staff_imports`).rejects.toThrow(/Hard delete is not allowed/);
    await expect(sql`truncate staff_imports`).rejects.toThrow(/Hard delete is not allowed/);
  });
});

describe('cancelling — 20261207000000/100 (TASK-036)', () => {
  const newRequest = async (userId: string, date: string) => {
    const [row] = await sql<[{ id: string }]>`
      insert into leave_requests (user_id, leave_type_id, start_date, end_date, reason)
      values (${userId}, ${LEAVE_TYPE_IDS.vacation}, ${date}, ${date}, 'Cancel guard test')
      returning id`;
    return row.id;
  };
  const cancel = (id: string, byId: string) =>
    sql`update leave_requests set status = 'cancelled', cancelled_by = ${byId} where id = ${id}`;
  const row = async (id: string) => {
    const [found] = await sql<
      [{ status: string; cancelledBy: string | null; cancelledAt: Date | null }]
    >`select status, cancelled_by as "cancelledBy", cancelled_at as "cancelledAt"
        from leave_requests where id = ${id}`;
    return found;
  };

  it('adds the cancelled status and audit action', async () => {
    const values = await sql<{ type: string; value: string }[]>`
      select t.typname as type, e.enumlabel as value
        from pg_enum e join pg_type t on t.oid = e.enumtypid
       where t.typname in ('leave_status', 'audit_action') and e.enumlabel = 'cancelled'
       order by t.typname`;
    expect(values).toEqual([
      { type: 'audit_action', value: 'cancelled' },
      { type: 'leave_status', value: 'cancelled' },
    ]);
  });

  it('lets the requester cancel a pending request, at the database’s own time', async () => {
    const id = await newRequest(USER_IDS.maya, '2027-10-01');
    await sql`update leave_requests
                 set status = 'cancelled', cancelled_by = ${USER_IDS.maya},
                     cancelled_at = '2020-01-01T00:00:00Z'
               where id = ${id}`;
    const after = await row(id);
    expect(after).toMatchObject({ status: 'cancelled', cancelledBy: USER_IDS.maya });
    // A forged time is replaced with now().
    expect(Date.now() - after.cancelledAt!.getTime()).toBeLessThan(60_000);
  });

  it('refuses a cancellation by anyone else — the manager, HR or another employee', async () => {
    const id = await newRequest(USER_IDS.maya, '2027-10-02');
    for (const other of [USER_IDS.daniel, USER_IDS.priya, USER_IDS.liam]) {
      await expect(cancel(id, other)).rejects.toThrow(/Only the person who asked/);
    }
    await expect(
      sql`update leave_requests set status = 'cancelled' where id = ${id}`,
    ).rejects.toThrow(/Only the person who asked/);
    expect((await row(id)).status).toBe('pending');
  });

  it('only cancels from pending, and a cancellation is final', async () => {
    const decided = await newRequest(USER_IDS.maya, '2027-10-05');
    await sql`update leave_requests set status = 'approved', decided_by = ${USER_IDS.daniel},
                decided_at = now() where id = ${decided}`;
    await expect(cancel(decided, USER_IDS.maya)).rejects.toThrow(/decisions are final/);

    const id = await newRequest(USER_IDS.maya, '2027-10-06');
    await cancel(id, USER_IDS.maya);
    const final = /decisions are final/;
    await expect(
      sql`update leave_requests set status = 'pending', cancelled_by = null, cancelled_at = null
           where id = ${id}`,
    ).rejects.toThrow(final);
    await expect(
      sql`update leave_requests set status = 'approved', cancelled_by = null, cancelled_at = null,
                decided_by = ${USER_IDS.daniel}, decided_at = now() where id = ${id}`,
    ).rejects.toThrow(final);
    await expect(
      sql`update leave_requests set cancelled_at = now() - interval '1 day' where id = ${id}`,
    ).rejects.toThrow(final);
  });

  it('keeps each status’s shape: no cancel fields on a pending or decided request, no decision on a cancelled one', async () => {
    const id = await newRequest(USER_IDS.maya, '2027-10-07');
    await expect(
      sql`update leave_requests set cancelled_by = ${USER_IDS.maya}, cancelled_at = now()
           where id = ${id}`,
    ).rejects.toThrow(/leave_requests_decision_consistency/);
    await expect(
      sql`update leave_requests set status = 'cancelled', cancelled_by = ${USER_IDS.maya},
                decided_by = ${USER_IDS.daniel}, decided_at = now() where id = ${id}`,
    ).rejects.toThrow(/leave_requests_decision_consistency/);
    await expect(
      sql`update leave_requests set status = 'cancelled', cancelled_by = ${USER_IDS.maya},
                decision_reason = 'why' where id = ${id}`,
    ).rejects.toThrow(/leave_requests_decision_consistency/);
  });

  it('still decides a pending request as before', async () => {
    const id = await newRequest(USER_IDS.maya, '2027-10-08');
    await sql`update leave_requests set status = 'approved', decided_by = ${USER_IDS.daniel},
                decided_at = now() where id = ${id}`;
    expect((await row(id)).status).toBe('approved');
  });
});
