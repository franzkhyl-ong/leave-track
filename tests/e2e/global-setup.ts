import postgres from 'postgres';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { addDays, todayISO } from '@/lib/utils/dates';
import { mintSession } from '../support/sessions';
import { enableAppRoleLogin, resetNamedDatabase, TEST_APP_ROLE_PASSWORD } from '../support/test-db';
import { E2E_DATABASE, E2E_SIGN_IN } from './config';

/**
 * Every run starts from the seed, so submissions from an earlier run can't 409. Then it signs
 * in one seeded user per role the way the app would after a code is checked: a real session
 * row (ADR-LeaveTrack-E003). The tokens reach the tests through the environment.
 * The app server connects as the app role (ADR-LeaveTrack-E004), as in production, so every
 * e2e test also proves its grants are enough.
 */
export default async function globalSetup() {
  const url = await resetNamedDatabase(E2E_DATABASE);
  await enableAppRoleLogin(TEST_APP_ROLE_PASSWORD);
  const sql = postgres(url, { max: 1, onnotice: () => undefined });
  try {
    for (const [role, email] of Object.entries(E2E_SIGN_IN)) {
      const [user] = await sql<[{ id: string }?]>`select id from users where email = ${email}`;
      if (!user) throw new Error(`Seeded ${role} ${email} is missing`);
      process.env[`E2E_SESSION_${role.toUpperCase()}`] = await mintSession(sql, user.id);
    }
    // The seed's dates are fixed, but the team calendar opens on this month (Manila's): give
    // Daniel's team one approved leave in it, with its audit rows like a real decision (TASK-035).
    const month = todayISO().slice(0, 7);
    await sql`
      with request as (
        insert into leave_requests
          (user_id, leave_type_id, start_date, end_date, reason, status, decided_by, decided_at)
        values
          (${USER_IDS.liam}, ${LEAVE_TYPE_IDS.unpaid}, ${`${month}-15`}, ${`${month}-16`},
           'Team calendar e2e', 'approved', ${USER_IDS.daniel}, now())
        returning id
      )
      insert into audit_log (leave_request_id, actor_id, action)
      select id, ${USER_IDS.liam}::uuid, 'submitted'::audit_action from request
      union all
      select id, ${USER_IDS.daniel}::uuid, 'approved'::audit_action from request`;
    // And a manager's own day off, approved by HR: HR's "People I review" tab shows it (TASK-040).
    await sql`
      with request as (
        insert into leave_requests
          (user_id, leave_type_id, start_date, end_date, reason, status, decided_by, decided_at)
        values
          (${USER_IDS.daniel}, ${LEAVE_TYPE_IDS.unpaid}, ${`${month}-17`}, ${`${month}-17`},
           'HR calendar e2e', 'approved', ${USER_IDS.priya}, now())
        returning id
      )
      insert into audit_log (leave_request_id, actor_id, action)
      select id, ${USER_IDS.daniel}::uuid, 'submitted'::audit_action from request
      union all
      select id, ${USER_IDS.priya}::uuid, 'approved'::audit_action from request`;
    // The seed's CTO credits have fixed dates and expire; give Maya one worked a week ago
    // (Manila), so her balance page always has a usable credit, whatever day the suite runs.
    await sql`
      insert into cto_credits (user_id, days, worked_on, reason, granted_by)
      values (${USER_IDS.maya}, 1, ${addDays(todayISO(), -7)}, 'Weekend release (e2e)',
              ${USER_IDS.daniel})`;
    // A pending CTO claim on Daniel's team, so the tablet and desktop sweep renders a claim card
    // on Approvals (TASK-047, TASK-048 AC4).
    await sql`
      insert into cto_claims (user_id, days, worked_on, reason)
      values (${USER_IDS.liam}, 1, ${addDays(todayISO(), -20)}, 'Weekend migration (e2e)')`;
  } finally {
    await sql.end({ timeout: 5 });
  }
}
