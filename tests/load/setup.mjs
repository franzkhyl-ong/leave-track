// @ts-check
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

/**
 * TASK-024 load test, step 1: a local "staging-equivalent" database, `leavetrack_load`, on the
 * throwaway test Postgres (never production — `assertLocal` refuses anything else).
 *
 * Migrations + the demo seed, then a synthetic organisation shaped like the BRD's: 800 staff
 * (2 HR admins, 60 managers, 738 employees), Vacation/Sick policies and balances, and three
 * years of history (30 requests a person, about 24,000, with their audit rows). Every address
 * is @load.example.com. `setseed` keeps the shape and sizes the same on every run.
 *
 * Then it signs everyone in the way the app does after a code is checked — a session row
 * holding the token's SHA-256 (ADR-LeaveTrack-E003) — and writes the tokens to
 * tests/load/.out/sessions.json (git-ignored) for k6.
 *
 * Plain JavaScript on purpose: it runs with `node`, without a TypeScript loader.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../..');
export const OUT = join(HERE, '.out');
export const LOAD_DATABASE = 'leavetrack_load';
export const APP_ROLE_PASSWORD = 'test-app-role-password'; // tests/support/test-db.ts
export const STAFF = 800;
export const MANAGERS = 60;
export const REQUESTS_PER_PERSON = 30;

const quiet = { onnotice: () => undefined };

/** Only ever a database on this machine. */
export function assertLocal(url) {
  const host = new URL(url).hostname;
  // URL.hostname keeps IPv6 brackets: "[::1]".
  if (!['localhost', '127.0.0.1', '[::1]'].includes(host)) {
    throw new Error(`The load test only runs against a local database, not ${host}.`);
  }
}

export function adminUrl() {
  const url =
    process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:55432/postgres';
  assertLocal(url);
  return url;
}

export function databaseUrl(database, { user, password } = {}) {
  const url = new URL(adminUrl());
  url.pathname = `/${database}`;
  if (user) url.username = user;
  if (password) url.password = password;
  return url.toString();
}

async function rebuildDatabase() {
  const admin = postgres(adminUrl(), { max: 1, ...quiet });
  try {
    await admin.unsafe(`drop database if exists ${LOAD_DATABASE} with (force)`);
    await admin.unsafe(`create database ${LOAD_DATABASE}`);
    // The app role is server-wide; give it the same test-only login the e2e suite uses.
    await admin.unsafe(`do $$ begin
      if exists (select 1 from pg_roles where rolname = 'leavetrack_app') then
        alter role leavetrack_app login password '${APP_ROLE_PASSWORD}';
      end if; end $$`);
  } finally {
    await admin.end({ timeout: 5 });
  }
  const sql = postgres(databaseUrl(LOAD_DATABASE), { max: 1, ...quiet });
  const migrations = join(ROOT, 'supabase/migrations');
  for (const file of readdirSync(migrations)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    await sql.unsafe(readFileSync(join(migrations, file), 'utf8'));
  }
  await sql.unsafe(readFileSync(join(ROOT, 'supabase/seed.sql'), 'utf8'));
  await sql.unsafe(`alter role leavetrack_app login password '${APP_ROLE_PASSWORD}'`);
  return sql;
}

/** The synthetic organisation and its history — set-based SQL, a few seconds. */
async function generateOrganisation(sql) {
  await sql.begin(async (tx) => {
    await tx`select setseed(0.24)`;
    await tx.unsafe(`
      -- Staff: HR (no manager), managers (reviewed by HR), employees spread over the managers.
      create temporary table load_staff on commit drop as
      select n,
             case when n <= 2 then 'hr_admin' when n <= ${2 + MANAGERS} then 'manager' else 'employee' end::public.user_role as role,
             gen_random_uuid() as id
      from generate_series(1, ${STAFF}) n;

      insert into users (id, name, email, role, manager_id, created_at)
      select s.id, 'Load Person ' || s.n, 'load.person' || s.n || '@load.example.com', s.role,
             case when s.role = 'employee'
               then (select m.id from load_staff m where m.n = 3 + ((s.n - 3) % ${MANAGERS}))
             end,
             now() - interval '3 years 1 month'
      from load_staff s;

      insert into leave_policies (user_id, leave_type_id, accrual_per_month)
      select s.id, t.id, case t.name when 'Vacation' then 1.25 else 0.83 end
      from load_staff s join leave_types t on t.tracks_balance;

      insert into leave_balances (user_id, leave_type_id, balance, updated_at)
      select s.id, t.id, round((random() * case t.name when 'Vacation' then 20 else 10 end)::numeric, 2),
             date_trunc('month', now())
      from load_staff s join leave_types t on t.tracks_balance;

      -- 30 requests a person, about 36 days apart over three years (never overlapping).
      create temporary table load_requests on commit drop as
      select gen_random_uuid() as id, s.id as user_id, s.n, s.role, k,
             now() - (k * interval '36 days') - (random() * interval '20 days') as created_at,
             random() as r_type, random() as r_status, random() as r_deleted,
             1 + floor(random() * 5)::int as days
      from load_staff s cross join generate_series(0, ${REQUESTS_PER_PERSON - 1}) k;

      insert into leave_requests
        (id, user_id, leave_type_id, start_date, end_date, reason, status, decided_by, decided_at,
         decision_reason, is_deleted, created_at)
      select r.id, r.user_id,
             (select id from leave_types where name =
               case when r.r_type < 0.7 then 'Vacation' when r.r_type < 0.95 then 'Sick' else 'Unpaid' end),
             (r.created_at + interval '10 days')::date,
             (r.created_at + interval '10 days')::date + (r.days - 1),
             'Load test request ' || r.k,
             d.status,
             case when d.status <> 'pending' then d.decider end,
             case when d.status <> 'pending' then r.created_at + interval '1 day' end,
             case when d.status = 'rejected' then 'Team cover needed' end,
             r.r_deleted < 0.02,
             r.created_at
      from load_requests r
      cross join lateral (
        select
          case when r.k = 0 and r.r_status < 0.3 then 'pending'
               when r.r_status < 0.85 then 'approved' else 'rejected' end::public.leave_status as status,
          coalesce(
            (select manager_id from users where id = r.user_id),
            -- No manager: HR decides; an HR admin's own leave goes to the other one.
            (select id from load_staff where n = case when r.n = 1 then 2 else 1 end)
          ) as decider
      ) d;

      insert into audit_log (leave_request_id, actor_id, action, occurred_at)
      select id, user_id, 'submitted', created_at from leave_requests
      where reason like 'Load test request %';
      insert into audit_log (leave_request_id, actor_id, action, occurred_at)
      select id, decided_by, status::text::public.audit_action, decided_at from leave_requests
      where reason like 'Load test request %' and status <> 'pending';
    `);
  });
  await sql`analyze`;
  const [counts] = await sql`
    select (select count(*) from users)::int as users,
           (select count(*) from leave_requests)::int as requests,
           (select count(*) from audit_log)::int as audit`;
  return counts;
}

/** One real session per load-test person (token → SHA-256 in `sessions`), for k6. */
async function mintSessions(sql) {
  const people = await sql`
    select id from users where email like '%@load.example.com' order by email`;
  const tokens = [];
  for (const { id } of people) {
    const token = randomBytes(32).toString('base64url');
    tokens.push({ token, hash: createHash('sha256').update(token).digest(), id });
  }
  await sql`
    insert into sessions (token_hash, user_id, expires_at)
    select unnest(${sql.array(
      tokens.map((t) => t.hash),
      17,
    )}::bytea[]),
           unnest(${sql.array(tokens.map((t) => t.id))}::uuid[]),
           now() + interval '8 hours'`;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'sessions.json'), JSON.stringify(tokens.map((t) => t.token)));
  return tokens.length;
}

export async function setupLoadDatabase() {
  const sql = await rebuildDatabase();
  try {
    const counts = await generateOrganisation(sql);
    const sessions = await mintSessions(sql);
    return { ...counts, sessions };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.stdout.write(`${JSON.stringify(await setupLoadDatabase())}\n`);
}
