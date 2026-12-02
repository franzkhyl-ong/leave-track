import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { decidedNotice, submittedNotice } from '@/lib/notifications/recipients';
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
