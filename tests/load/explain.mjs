// @ts-check
import postgres from 'postgres';
import { databaseUrl, LOAD_DATABASE } from './setup.mjs';

/**
 * Query plans behind the load test (TASK-024): runs the list, count, balance and audit queries
 * with EXPLAIN (ANALYZE, BUFFERS) against `leavetrack_load` and prints, for each, the execution
 * time (median of 5) and the plan's shape — an index scan, or a sort over every row.
 *   node tests/load/explain.mjs            (after `npm run test:load` or setup.mjs)
 */

const sql = postgres(databaseUrl(LOAD_DATABASE), { max: 1, onnotice: () => undefined });
const say = (text) => process.stdout.write(`${text}\n`);

const VIEW = `
  select r.id, r.user_id, lt.name, r.start_date, r.end_date, r.days, r.reason, r.status,
         d.name as decider, r.decided_at, r.created_at, u.name, u.email
  from leave_requests r
  join users u on u.id = r.user_id
  join leave_types lt on lt.id = r.leave_type_id
  left join users d on d.id = r.decided_by`;

const AUDIT = `
  select a.id, a.action, a.occurred_at, actor.name, e.name, r.start_date, r.status, lt.name,
         count(*) over ()::int as remaining
  from audit_log a
  join leave_requests r on r.id = a.leave_request_id
  join users e on e.id = r.user_id
  join users actor on actor.id = a.actor_id
  join leave_types lt on lt.id = r.leave_type_id
  left join users d on d.id = r.decided_by
  where not r.is_deleted`;

async function plan(label, text, params) {
  const times = [];
  let shape = '';
  for (let i = 0; i < 5; i += 1) {
    const [row] = await sql.unsafe(`explain (analyze, buffers, format json) ${text}`, params);
    const [result] = row['QUERY PLAN'];
    times.push(result['Execution Time']);
    const nodes = [];
    (function walk(node) {
      const relation = node['Index Name'] ?? node['Relation Name'] ?? '';
      nodes.push(`${node['Node Type']}${relation ? ` (${relation})` : ''}`);
      for (const child of node.Plans ?? []) walk(child);
    })(result.Plan);
    shape = nodes
      .filter((n) => /Scan|Sort|Limit|Aggregate/.test(n))
      .slice(0, 4)
      .join(' → ');
  }
  times.sort((a, b) => a - b);
  say(`${label.padEnd(44)} ${times[2].toFixed(2).padStart(7)} ms   ${shape}`);
}

const [person] = await sql`select id from users where email = 'load.person500@load.example.com'`;
const id = person.id;
const [cursor] = await sql`
  select created_at, id from leave_requests where user_id = ${id} and not is_deleted
  order by created_at desc, id desc offset 19 limit 1`;
const [auditCursor] = await sql`
  select a.occurred_at, a.id from audit_log a order by a.occurred_at desc, a.id desc
  offset 99 limit 1`;

say(`Query plans — leavetrack_load, one person with ~30 requests; median of 5 runs`);
await plan(
  'My requests, before: every request',
  `${VIEW} where r.user_id = $1 and not r.is_deleted order by r.created_at desc, r.id`,
  [id],
);
await plan(
  'My requests, after: page 1 (21 rows)',
  `${VIEW} where r.user_id = $1 and not r.is_deleted order by r.created_at desc, r.id desc limit 21`,
  [id],
);
await plan(
  'My requests, after: page 2 (cursor)',
  `${VIEW} where r.user_id = $1 and not r.is_deleted and (r.created_at, r.id) < ($2::timestamptz, $3::uuid) order by r.created_at desc, r.id desc limit 21`,
  [id, cursor.created_at, cursor.id],
);
await plan(
  'Tab counts (group by status)',
  'select status, count(*) from leave_requests where user_id = $1 and not is_deleted group by status',
  [id],
);
await plan(
  'Balances (with pending days)',
  `select lt.id, b.balance, (select sum(r.days) from leave_requests r where r.user_id = $1 and r.leave_type_id = lt.id and r.status = 'pending' and not r.is_deleted) from leave_types lt left join leave_balances b on b.leave_type_id = lt.id and b.user_id = $1 order by lt.id`,
  [id],
);
await plan(
  'Audit report, before: newest 500',
  `${AUDIT} order by a.occurred_at desc, a.id limit 500`,
  [],
);
await plan(
  'Audit report, after: page 1 (101 rows)',
  `${AUDIT} order by a.occurred_at desc, a.id desc limit 101`,
  [],
);
await plan(
  'Audit report, after: page 2 (cursor)',
  `${AUDIT} and (a.occurred_at, a.id) < ($1::timestamptz, $2::uuid) order by a.occurred_at desc, a.id desc limit 101`,
  [auditCursor.occurred_at, auditCursor.id],
);
await plan(
  'Audit report, one employee',
  `${AUDIT} and r.user_id = $1 order by a.occurred_at desc, a.id desc limit 101`,
  [id],
);
await sql.end();
