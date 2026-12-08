import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import {
  ctoClaimDecidedNotice,
  ctoClaimSubmittedNotice,
  ctoCreditedNotice,
  decidedNotice,
  submittedNotice,
} from '@/lib/notifications/recipients';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * Who gets a notification (TASK-025), against real Postgres: the queues' own rules (AGENTS.md
 * rule 1) and never a leaver (rule 7). Seeded: Daniel manages Maya; Daniel and Sofia (managers)
 * and Priya (HR) have no manager. A second HR admin, Hugo, is added here.
 */

let db: TestDatabase;
let sql: postgres.Sql;
const HUGO = '00000000-0000-4000-8000-0000000000c1';

async function request(
  userId: string,
  status: 'pending' | 'approved' | 'rejected' = 'pending',
  decider?: string,
) {
  const [row] = await sql<[{ id: string }]>`
    insert into leave_requests
      (user_id, leave_type_id, start_date, end_date, start_half_day, reason, status, decided_by,
       decided_at, decision_reason)
    values (${userId}, ${LEAVE_TYPE_IDS.vacation}, '2027-03-01', '2027-03-03', true, 'Spring break',
            ${status}, ${status === 'pending' ? null : decider!},
            ${status === 'pending' ? null : new Date('2027-02-20T10:00:00Z')},
            ${status === 'rejected' ? 'Team cover needed' : null})
    returning id`;
  return row.id;
}

const addresses = (to: { email: string }[]) => to.map((r) => r.email).sort();

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
  await db.applySeed();
  await sql`
    insert into users (id, name, email, role)
    values (${HUGO}, 'Hugo Hale', 'hugo.hale@example.com', 'hr_admin')`;
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

describe('AC2 — a new request emails its approver', () => {
  it('an employee’s request → their manager only (not HR)', async () => {
    const notice = await submittedNotice(await request(USER_IDS.maya), sql);
    expect(notice?.to).toEqual([
      { id: USER_IDS.daniel, name: 'Daniel Okafor', email: 'daniel.okafor@example.com' },
    ]);
    expect(notice?.request).toEqual({
      requesterName: 'Maya Santos',
      leaveType: 'Vacation',
      startDate: '2027-03-01',
      endDate: '2027-03-03',
      days: 2.5,
      reason: 'Spring break',
    });
  });

  it('someone with no manager → every HR admin', async () => {
    const notice = await submittedNotice(await request(USER_IDS.daniel), sql);
    expect(addresses(notice!.to)).toEqual(['hugo.hale@example.com', 'priya.raman@example.com']);
  });

  it('an HR admin’s own request → the other HR admin, never themselves', async () => {
    const notice = await submittedNotice(await request(USER_IDS.priya), sql);
    expect(addresses(notice!.to)).toEqual(['hugo.hale@example.com']);
  });

  it('never a leaver: an HR admin who left is skipped', async () => {
    await sql`update users set deactivated_at = now() where id = ${HUGO}`;
    try {
      const notice = await submittedNotice(await request(USER_IDS.sofia), sql);
      expect(addresses(notice!.to)).toEqual(['priya.raman@example.com']);
    } finally {
      await sql`update users set deactivated_at = null where id = ${HUGO}`;
    }
  });

  it('nothing for a request already decided or deleted, or that doesn’t exist', async () => {
    expect(
      await submittedNotice(await request(USER_IDS.maya, 'approved', USER_IDS.daniel), sql),
    ).toBeNull();
    const deleted = await request(USER_IDS.maya);
    await sql`update leave_requests set is_deleted = true where id = ${deleted}`;
    expect(await submittedNotice(deleted, sql)).toBeNull();
    expect(await submittedNotice('00000000-0000-4000-8000-00000000dead', sql)).toBeNull();
  });
});

describe('AC1 — a decision emails the employee', () => {
  it('approved → the requester, with the decider', async () => {
    const notice = await decidedNotice(
      await request(USER_IDS.maya, 'approved', USER_IDS.daniel),
      sql,
    );
    expect(notice).toMatchObject({
      status: 'approved',
      deciderName: 'Daniel Okafor',
      decisionReason: null,
      to: { id: USER_IDS.maya, name: 'Maya Santos', email: 'maya.santos@example.com' },
    });
  });

  it('rejected → the requester, with the reason', async () => {
    const notice = await decidedNotice(
      await request(USER_IDS.daniel, 'rejected', USER_IDS.priya),
      sql,
    );
    expect(notice).toMatchObject({
      status: 'rejected',
      deciderName: 'Priya Raman',
      decisionReason: 'Team cover needed',
      to: { id: USER_IDS.daniel },
    });
  });

  it('nothing while pending, and never to a requester who has left', async () => {
    expect(await decidedNotice(await request(USER_IDS.maya), sql)).toBeNull();
    const id = await request(USER_IDS.liam, 'approved', USER_IDS.daniel);
    await sql`update users set deactivated_at = now() where id = ${USER_IDS.liam}`;
    try {
      expect(await decidedNotice(id, sql)).toBeNull();
    } finally {
      await sql`update users set deactivated_at = null where id = ${USER_IDS.liam}`;
    }
  });
});

/** CTO (TASK-049): the same rules for claims, their decisions, and credits granted directly. */
let workedDay = 0;
async function ctoClaim(userId: string) {
  // One credit per person per day worked: every claim gets its own day.
  workedDay += 1;
  const [row] = await sql<[{ id: string }]>`
    insert into cto_claims (user_id, days, worked_on, reason)
    values (${userId}, 1, ${'2026-10-01'}::date + ${workedDay}::int, 'Weekend release')
    returning id`;
  return row.id;
}
async function decideClaim(id: string, decider: string, reject?: string) {
  if (reject) {
    await sql`
      update cto_claims set status = 'rejected', decided_by = ${decider}, decided_at = now(),
        decision_reason = ${reject}
      where id = ${id}`;
    return;
  }
  await sql`
    update cto_claims set status = 'approved', decided_by = ${decider}, decided_at = now()
    where id = ${id}`;
  await sql`
    insert into cto_credits (user_id, days, worked_on, reason, granted_by, claim_id)
    select user_id, days, worked_on, reason, ${decider}, id from cto_claims where id = ${id}`;
}
async function grant(userId: string, grantedBy: string) {
  workedDay += 1;
  const [row] = await sql<[{ id: string }]>`
    insert into cto_credits (user_id, days, worked_on, reason, granted_by)
    values (${userId}, 0.5, ${'2026-10-01'}::date + ${workedDay}::int, 'Inventory count',
            ${grantedBy})
    returning id`;
  return row.id;
}
async function asLeaver(userId: string, run: () => Promise<void>) {
  await sql`update users set deactivated_at = now() where id = ${userId}`;
  try {
    await run();
  } finally {
    await sql`update users set deactivated_at = null where id = ${userId}`;
  }
}

describe('TASK-049 AC1 — a CTO claim emails its reviewer', () => {
  it('an employee’s claim → their manager only', async () => {
    const notice = await ctoClaimSubmittedNotice(await ctoClaim(USER_IDS.maya), sql);
    expect(notice?.to).toEqual([
      { id: USER_IDS.daniel, name: 'Daniel Okafor', email: 'daniel.okafor@example.com' },
    ]);
    expect(notice?.claim).toMatchObject({
      name: 'Maya Santos',
      days: 1,
      reason: 'Weekend release',
    });
  });

  it('someone with no manager → every HR admin; an HR admin’s own → never themselves', async () => {
    expect(
      addresses((await ctoClaimSubmittedNotice(await ctoClaim(USER_IDS.daniel), sql))!.to),
    ).toEqual(['hugo.hale@example.com', 'priya.raman@example.com']);
    expect(
      addresses((await ctoClaimSubmittedNotice(await ctoClaim(USER_IDS.priya), sql))!.to),
    ).toEqual(['hugo.hale@example.com']);
  });

  it('never a reviewer who has left', async () => {
    const id = await ctoClaim(USER_IDS.maya);
    await asLeaver(USER_IDS.daniel, async () => {
      expect((await ctoClaimSubmittedNotice(id, sql))?.to).toEqual([]);
    });
  });

  it('nothing once it is no longer pending, or for a claim that doesn’t exist', async () => {
    const cancelled = await ctoClaim(USER_IDS.maya);
    await sql`update cto_claims set status = 'cancelled', cancelled_at = now() where id = ${cancelled}`;
    expect(await ctoClaimSubmittedNotice(cancelled, sql)).toBeNull();
    const decided = await ctoClaim(USER_IDS.maya);
    await decideClaim(decided, USER_IDS.daniel);
    expect(await ctoClaimSubmittedNotice(decided, sql)).toBeNull();
    expect(await ctoClaimSubmittedNotice('00000000-0000-4000-8000-00000000dead', sql)).toBeNull();
  });
});

describe('TASK-049 AC2 — a claim’s decision emails the claimant', () => {
  it('approved → the claimant, with the decider and the credit’s use-by day from the database', async () => {
    const id = await ctoClaim(USER_IDS.maya);
    await decideClaim(id, USER_IDS.daniel);
    const notice = await ctoClaimDecidedNotice(id, sql);
    const [credit] = await sql<[{ expiresOn: string }]>`
      select expires_on::text as "expiresOn" from cto_credits where claim_id = ${id}`;
    expect(notice).toMatchObject({
      status: 'approved',
      deciderName: 'Daniel Okafor',
      decisionReason: null,
      expiresOn: credit.expiresOn,
      to: { id: USER_IDS.maya, name: 'Maya Santos', email: 'maya.santos@example.com' },
    });
  });

  it('rejected → the reason, and no use-by day', async () => {
    const id = await ctoClaim(USER_IDS.daniel);
    await decideClaim(id, USER_IDS.priya, 'Normal shift');
    expect(await ctoClaimDecidedNotice(id, sql)).toMatchObject({
      status: 'rejected',
      deciderName: 'Priya Raman',
      decisionReason: 'Normal shift',
      expiresOn: null,
      to: { id: USER_IDS.daniel },
    });
  });

  it('nothing while pending or once cancelled, and never to a claimant who has left', async () => {
    expect(await ctoClaimDecidedNotice(await ctoClaim(USER_IDS.maya), sql)).toBeNull();
    const cancelled = await ctoClaim(USER_IDS.maya);
    await sql`update cto_claims set status = 'cancelled', cancelled_at = now() where id = ${cancelled}`;
    expect(await ctoClaimDecidedNotice(cancelled, sql)).toBeNull();
    const id = await ctoClaim(USER_IDS.liam);
    await decideClaim(id, USER_IDS.daniel);
    await asLeaver(USER_IDS.liam, async () => {
      expect(await ctoClaimDecidedNotice(id, sql)).toBeNull();
    });
  });
});

describe('TASK-049 AC3 — CTO credited directly emails the person credited', () => {
  it('a grant → the person, with who credited it and the use-by day', async () => {
    const id = await grant(USER_IDS.maya, USER_IDS.daniel);
    const [credit] = await sql<[{ expiresOn: string }]>`
      select expires_on::text as "expiresOn" from cto_credits where id = ${id}`;
    expect(await ctoCreditedNotice(id, sql)).toMatchObject({
      credit: { name: 'Maya Santos', days: 0.5, reason: 'Inventory count' },
      grantedByName: 'Daniel Okafor',
      expiresOn: credit.expiresOn,
      to: { id: USER_IDS.maya, email: 'maya.santos@example.com' },
    });
  });

  it('nothing for a claim’s credit (its decision email says it), or to someone who has left', async () => {
    const claimId = await ctoClaim(USER_IDS.maya);
    await decideClaim(claimId, USER_IDS.daniel);
    const [fromClaim] = await sql<[{ id: string }]>`
      select id from cto_credits where claim_id = ${claimId}`;
    expect(await ctoCreditedNotice(fromClaim.id, sql)).toBeNull();
    const id = await grant(USER_IDS.liam, USER_IDS.daniel);
    await asLeaver(USER_IDS.liam, async () => {
      expect(await ctoCreditedNotice(id, sql)).toBeNull();
    });
  });
});
