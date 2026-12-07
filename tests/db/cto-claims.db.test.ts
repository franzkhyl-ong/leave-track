import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { countApprovalsWaiting } from '@/lib/data/approvals-waiting';
import { getCtoCredits } from '@/lib/data/cto';
import {
  cancelCtoClaim,
  countPendingCtoClaims,
  decideCtoClaim,
  getMyCtoClaims,
  getPendingCtoClaims,
  submitCtoClaim,
} from '@/lib/data/cto-claims';
import { type ApproverIdentity } from '@/lib/data/team';
import { USER_IDS } from '@/lib/mock/fixtures';
import { createTestDatabase, type TestDatabase } from '../support/test-db';
import { APP_ROLE } from '../support/test-db';

/**
 * TASK-047 — CTO claims, against real Postgres. Daniel manages Maya, Liam, Aisha, Tomás, Hannah;
 * Sofia manages Noah and Grace; Priya is HR; Daniel and Sofia have no manager. Today is pinned.
 */

let db: TestDatabase;
let sql: postgres.Sql;
const TODAY = '2027-01-20';
const LEAVER = '00000000-0000-4000-8000-000000000099';
const daniel: ApproverIdentity = { id: USER_IDS.daniel, role: 'manager' };
const sofia: ApproverIdentity = { id: USER_IDS.sofia, role: 'manager' };
const priya: ApproverIdentity = { id: USER_IDS.priya, role: 'hr_admin' };

const claim = (
  userId: string,
  fields: Partial<{ days: number; workedOn: string; reason: string }> = {},
) =>
  submitCtoClaim(
    userId,
    { days: 1, workedOn: '2027-01-16', reason: 'Saturday cutover', ...fields },
    sql,
    { today: TODAY },
  );
const decide = (approver: ApproverIdentity, id: string, reject?: string) =>
  decideCtoClaim(
    approver,
    id,
    reject ? { decision: 'reject', reason: reject } : { decision: 'approve' },
    sql,
    { today: TODAY },
  );

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
  await db.applySeed();
  await sql`
    insert into users (id, name, email, role, manager_id, deactivated_at)
    values (${LEAVER}, 'Lena Left', 'lena.left@example.com', 'employee', ${USER_IDS.daniel}, null)`;
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

describe('claiming (AC3)', () => {
  it('a claim is pending, for the session user, and listed for them', async () => {
    const mine = await claim(USER_IDS.maya);
    expect(mine).toMatchObject({
      status: 'pending',
      days: 1,
      workedOn: '2027-01-16',
      claimant: { name: 'Maya Santos' },
    });
    expect((await getMyCtoClaims(USER_IDS.maya, sql)).map((c) => c.id)).toContain(mine.id);
  });

  it('refuses a future day, an expired one, and less than half a day', async () => {
    await expect(claim(USER_IDS.maya, { workedOn: '2027-01-21' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(claim(USER_IDS.maya, { workedOn: '2026-10-19' })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(claim(USER_IDS.maya, { days: 0.25 })).rejects.toThrow(/check/);
  });
});

describe('leavers and the badge', () => {
  it('someone who has left can’t claim', async () => {
    const LEFT = '00000000-0000-4000-8000-000000000098';
    await sql`
      insert into users (id, name, email, role, manager_id, deactivated_at)
      values (${LEFT}, 'Leo Left', 'leo.left@example.com', 'employee', ${USER_IDS.daniel}, now())`;
    await expect(claim(LEFT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('the Approvals badge counts pending leave requests and CTO claims together', async () => {
    const before = await countApprovalsWaiting(sofia, sql);
    await claim(USER_IDS.grace, { workedOn: '2027-01-17' });
    expect(await countApprovalsWaiting(sofia, sql)).toBe(before + 1);
  });
});

describe('who decides (AC1)', () => {
  it('the claimant’s manager sees it in their queue and the count; nobody else does', async () => {
    const liam = await claim(USER_IDS.liam);
    expect((await getPendingCtoClaims(daniel, sql)).map((c) => c.id)).toContain(liam.id);
    expect(await countPendingCtoClaims(daniel, sql)).toBe(
      (await getPendingCtoClaims(daniel, sql)).length,
    );
    expect((await getPendingCtoClaims(sofia, sql)).map((c) => c.id)).not.toContain(liam.id);
    expect((await getPendingCtoClaims(priya, sql)).map((c) => c.id)).not.toContain(liam.id);
  });

  it('another team’s manager, HR on a managed person, and an employee get 403 — nothing changes', async () => {
    const aisha = await claim(USER_IDS.aisha);
    await expect(decide(sofia, aisha.id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(decide(priya, aisha.id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(decide({ id: USER_IDS.maya, role: 'employee' }, aisha.id)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    const [row] = await sql`select status from cto_claims where id = ${aisha.id}`;
    expect(row?.status).toBe('pending');
  });

  it('HR decides claims of people with no manager, but never their own', async () => {
    const danielsClaim = await claim(USER_IDS.daniel);
    expect((await getPendingCtoClaims(priya, sql)).map((c) => c.id)).toContain(danielsClaim.id);
    const priyasClaim = await claim(USER_IDS.priya);
    expect((await getPendingCtoClaims(priya, sql)).map((c) => c.id)).not.toContain(priyasClaim.id);
    await expect(decide(priya, priyasClaim.id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('a leaver’s pending claim stays with their manager (rule 7)', async () => {
    const lena = await claim(LEAVER);
    await sql`update users set deactivated_at = now() where id = ${LEAVER}`;
    const queue = await getPendingCtoClaims(daniel, sql);
    expect(queue.find((c) => c.id === lena.id)?.claimant.left).toBe(true);
  });
});

describe('deciding (AC2)', () => {
  it('approving writes the decision and exactly one credit, granted by the decider', async () => {
    const tomas = await claim(USER_IDS.tomas, { days: 1.5, workedOn: '2027-01-10' });
    const outcome = await decide(daniel, tomas.id);
    expect(outcome).toMatchObject({ claimId: tomas.id, status: 'approved' });
    const credits = await sql`select * from cto_credits where claim_id = ${tomas.id}`;
    expect(credits).toHaveLength(1);
    expect(credits[0]).toMatchObject({ user_id: USER_IDS.tomas, granted_by: USER_IDS.daniel });
    const summary = await getCtoCredits(USER_IDS.tomas, sql, { today: TODAY });
    expect(summary.available).toBe(1.5);
    expect(summary.credits[0]?.expiresOn).toBe('2027-04-10');
  });

  it('rejecting needs a reason (the schema), credits nothing, and records why', async () => {
    const hannah = await claim(USER_IDS.hannah);
    await decide(daniel, hannah.id, 'That was a normal shift');
    expect(await sql`select 1 from cto_credits where claim_id = ${hannah.id}`).toHaveLength(0);
    const [mine] = (await getMyCtoClaims(USER_IDS.hannah, sql)).filter((c) => c.id === hannah.id);
    expect(mine).toMatchObject({
      status: 'rejected',
      decisionReason: 'That was a normal shift',
      decider: { name: 'Daniel Okafor' },
    });
  });

  it('decisions are final: deciding again is 409, and the database refuses a change too', async () => {
    const grace = await claim(USER_IDS.grace);
    await decide(sofia, grace.id);
    await expect(decide(sofia, grace.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(
      sql`update cto_claims set status = 'rejected', decision_reason = 'x' where id = ${grace.id}`,
    ).rejects.toThrow(/decisions are final/);
    await expect(sql`delete from cto_claims where id = ${grace.id}`).rejects.toThrow(
      /Hard delete is not allowed/,
    );
  });

  it('a claim becomes at most one credit, even written directly', async () => {
    const [first] = await sql<{ id: string }[]>`
      select claim_id as id from cto_credits where claim_id is not null limit 1`;
    const id = first!.id;
    await expect(
      sql`insert into cto_credits (user_id, days, worked_on, reason, granted_by, claim_id)
          values (${USER_IDS.tomas}, 1, '2027-01-10', 'Again', ${USER_IDS.daniel}, ${id})`,
    ).rejects.toThrow(/cto_credits_claim_idx/);
  });

  it('the database refuses a decider outside the scope, and self-decisions', async () => {
    const noah = await claim(USER_IDS.noah);
    await expect(
      sql`update cto_claims set status = 'approved', decided_by = ${USER_IDS.daniel}, decided_at = now()
          where id = ${noah.id}`,
    ).rejects.toThrow(/may not decide CTO claim/);
    const sofiasClaim = await claim(USER_IDS.sofia);
    await expect(
      sql`update cto_claims set status = 'approved', decided_by = ${USER_IDS.sofia}, decided_at = now()
          where id = ${sofiasClaim.id}`,
    ).rejects.toThrow(/Nobody decides their own/);
  });

  it('approving a claim whose credit would already have expired is refused; it can still be rejected', async () => {
    const old = await claim(USER_IDS.liam, { workedOn: '2026-10-25' });
    await expect(
      decideCtoClaim(daniel, old.id, { decision: 'approve' }, sql, { today: '2027-01-26' }),
    ).rejects.toMatchObject({
      code: 'CONFLICT',
      message: expect.stringMatching(/reject it instead/),
    });
    await expect(
      decideCtoClaim(daniel, old.id, { decision: 'reject', reason: 'Too late' }, sql, {
        today: '2027-01-26',
      }),
    ).resolves.toMatchObject({ status: 'rejected' });
  });
});

describe('one CTO credit per person per day worked (code review)', () => {
  it('a day already credited can’t be claimed; two live claims for a day can’t exist', async () => {
    await sql`
      insert into cto_credits (user_id, days, worked_on, reason, granted_by)
      values (${USER_IDS.liam}, 1, '2027-01-05', 'Granted', ${USER_IDS.daniel})`;
    await expect(claim(USER_IDS.liam, { workedOn: '2027-01-05' })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
    await claim(USER_IDS.liam, { workedOn: '2027-01-06' });
    await expect(claim(USER_IDS.liam, { workedOn: '2027-01-06' })).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });

  it('a cancelled or rejected claim frees the day', async () => {
    const first = await claim(USER_IDS.hannah, { workedOn: '2027-01-07' });
    await cancelCtoClaim(USER_IDS.hannah, first.id, sql);
    await expect(claim(USER_IDS.hannah, { workedOn: '2027-01-07' })).resolves.toMatchObject({
      status: 'pending',
    });
  });

  it('approving is refused (409) if the day was granted meanwhile — nothing is credited twice', async () => {
    const pending = await claim(USER_IDS.aisha, { workedOn: '2027-01-08' });
    await sql`
      insert into cto_credits (user_id, days, worked_on, reason, granted_by)
      values (${USER_IDS.aisha}, 1, '2027-01-08', 'Granted meanwhile', ${USER_IDS.daniel})`;
    await expect(decide(daniel, pending.id)).rejects.toMatchObject({ code: 'CONFLICT' });
    const [row] = await sql`select status from cto_claims where id = ${pending.id}`;
    expect(row?.status).toBe('pending');
  });
});

describe('cancelling (AC4)', () => {
  it('only the claimant cancels, only while pending; a retry succeeds', async () => {
    const aisha = await claim(USER_IDS.aisha, { workedOn: '2027-01-15' });
    await expect(cancelCtoClaim(USER_IDS.liam, aisha.id, sql)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(cancelCtoClaim(USER_IDS.aisha, aisha.id, sql)).resolves.toMatchObject({
      status: 'cancelled',
    });
    await expect(cancelCtoClaim(USER_IDS.aisha, aisha.id, sql)).resolves.toMatchObject({
      status: 'cancelled',
    });
    expect((await getPendingCtoClaims(daniel, sql)).map((c) => c.id)).not.toContain(aisha.id);

    const decided = await claim(USER_IDS.aisha, { workedOn: '2027-01-14' });
    await decide(daniel, decided.id);
    await expect(cancelCtoClaim(USER_IDS.aisha, decided.id, sql)).rejects.toMatchObject({
      code: 'CONFLICT',
    });
  });
});

describe('grants (AC1)', () => {
  it('the app role may insert only a claim’s own fields and update only its decision fields', async () => {
    const rows = await sql<{ privilege: string; columns: string }[]>`
      select privilege_type as privilege, string_agg(column_name, ',' order by column_name) as columns
      from information_schema.column_privileges
      where grantee = ${APP_ROLE} and table_name = 'cto_claims' and privilege_type in ('INSERT', 'UPDATE')
      group by privilege_type order by privilege_type`;
    expect(rows).toEqual([
      { privilege: 'INSERT', columns: 'days,reason,user_id,worked_on' },
      { privilege: 'UPDATE', columns: 'cancelled_at,decided_at,decided_by,decision_reason,status' },
    ]);
  });
});
