import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getAuditReport, getOrgStats } from '@/lib/data/audit';
import { getPolicyTable } from '@/lib/data/policies';
import { getEmployee, listEmployees } from '@/lib/data/users';
import { auditLog, LEAVE_TYPE_IDS, leaveRequests, USER_IDS, users } from '@/lib/mock/fixtures';
import { todayISO } from '@/lib/utils/dates';
import { createTestDatabase, type TestDatabase } from '../support/test-db';
import { decodeCursor } from '@/lib/validation/pagination';

/**
 * TASK-015 — the HR audit report, dashboard counts and policies table against real Postgres
 * (seeded from the fixtures). Seed: one `submitted` audit row per request plus one decision row
 * per decided request. Liam's "Duplicate of an earlier request" is soft-deleted.
 * Tests that add rows use Grace (Sofia's report), who isn't asserted on elsewhere.
 */

let db: TestDatabase;
let sql: postgres.Sql;

const activeRequests = leaveRequests.filter((request) => !request.isDeleted);
const deletedRequest = leaveRequests.find((request) => request.isDeleted)!;
/** The Manila calendar day a stored moment falls on (TASK-038). */
const manilaDay = (moment: string) => todayISO(new Date(moment));

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
  await db.applySeed();
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

/** A request with audit rows at fixed times (insert only — audit_log is append-only). */
async function requestWithHistory(
  userId: string,
  events: { action: 'submitted' | 'approved' | 'rejected'; at: string; actorId: string }[],
  { startDate, deleted = false }: { startDate: string; deleted?: boolean },
) {
  const decision = events.find((event) => event.action !== 'submitted');
  const [row] = await sql<[{ id: string }]>`
    insert into leave_requests
      (user_id, leave_type_id, start_date, end_date, reason, status, decided_by, decided_at,
       decision_reason, is_deleted, created_at)
    values
      (${userId}, ${LEAVE_TYPE_IDS.vacation}, ${startDate}, ${startDate}, 'Audit test',
       ${decision?.action ?? 'pending'}, ${decision?.actorId ?? null}, ${decision?.at ?? null},
       ${decision?.action === 'rejected' ? 'Audit test reason' : null}, ${deleted},
       ${events[0]!.at})
    returning id`;
  for (const event of events) {
    await sql`
      insert into audit_log (leave_request_id, actor_id, action, occurred_at)
      values (${row.id}, ${event.actorId}, ${event.action}, ${event.at})`;
  }
  return row.id;
}

describe('AC1 — every request an employee made, with status, decider and time', () => {
  it('returns each of Maya’s requests with its current status and decision', async () => {
    const report = await getAuditReport({ userId: USER_IDS.maya }, {}, sql);
    const mayas = activeRequests.filter((request) => request.userId === USER_IDS.maya);

    // Every request appears — each has at least its `submitted` row.
    const requestIds = new Set(report.entries.map((entry) => entry.leaveRequestId));
    expect(requestIds).toEqual(new Set(mayas.map((request) => request.id)));
    for (const request of mayas) {
      const entry = report.entries.find((e) => e.leaveRequestId === request.id)!;
      expect(entry.request).toMatchObject({
        id: request.id,
        status: request.status,
        decidedBy: request.decidedBy,
        decidedAt: request.decidedAt ? new Date(request.decidedAt).toISOString() : null,
      });
      expect(entry.request.decider?.id ?? null).toBe(request.decidedBy);
    }
    // …and every audit row for them, newest first.
    const expected = auditLog.filter((entry) => requestIds.has(entry.leaveRequestId));
    expect(report.entries.map((e) => e.id).sort()).toEqual(expected.map((e) => e.id).sort());
    const times = report.entries.map((e) => e.occurredAt);
    expect(times).toEqual([...times].sort().reverse());
    expect(report).toMatchObject({ total: expected.length, first: 1, nextCursor: null });
  });

  it('names who acted on each entry (the decider on decisions)', async () => {
    const report = await getAuditReport({ userId: USER_IDS.maya }, {}, sql);
    const rejected = report.entries.find((entry) => entry.action === 'rejected')!;
    expect(rejected.actor).toMatchObject({ id: USER_IDS.daniel, role: 'manager' });
    const submitted = report.entries.filter((entry) => entry.action === 'submitted');
    expect(submitted.every((entry) => entry.actorId === USER_IDS.maya)).toBe(true);
  });

  it('never includes anyone else’s requests', async () => {
    const report = await getAuditReport({ userId: USER_IDS.maya }, {}, sql);
    expect(report.entries.every((entry) => entry.employee.id === USER_IDS.maya)).toBe(true);
  });

  it('goes back 3+ years — there is no time cutoff', async () => {
    const old = await requestWithHistory(
      USER_IDS.grace,
      [
        { action: 'submitted', at: '2023-02-01T09:00:00Z', actorId: USER_IDS.grace },
        { action: 'approved', at: '2023-02-02T10:00:00Z', actorId: USER_IDS.sofia },
      ],
      { startDate: '2023-03-06' },
    );
    const report = await getAuditReport({ userId: USER_IDS.grace }, {}, sql);
    const entries = report.entries.filter((entry) => entry.leaveRequestId === old);
    expect(entries.map((entry) => entry.action).sort()).toEqual(['approved', 'submitted']);
    expect(entries[0]!.request).toMatchObject({ status: 'approved', decidedBy: USER_IDS.sofia });
  });
});

describe('AC2 — soft-deleted requests are left out, never purged', () => {
  it('excludes the deleted request but keeps it and its audit rows in the tables', async () => {
    const report = await getAuditReport({ userId: USER_IDS.liam }, {}, sql);
    expect(report.entries.map((e) => e.leaveRequestId)).not.toContain(deletedRequest.id);
    expect(report.retainedDeleted).toBe(1);

    const [request] = await sql<{ isDeleted: boolean }[]>`
      select is_deleted as "isDeleted" from leave_requests where id = ${deletedRequest.id}`;
    expect(request).toEqual({ isDeleted: true });
    const [{ count }] = await sql<[{ count: number }]>`
      select count(*)::int as count from audit_log where leave_request_id = ${deletedRequest.id}`;
    expect(count).toBe(auditLog.filter((e) => e.leaveRequestId === deletedRequest.id).length);
    expect(count).toBeGreaterThan(0);
  });

  it('counts retained deletions only within the filters', async () => {
    expect((await getAuditReport({ userId: USER_IDS.maya }, {}, sql)).retainedDeleted).toBe(0);
    // The deleted request was submitted on 30 May 2026.
    const outside = await getAuditReport({ from: '2026-06-01' }, {}, sql);
    expect(outside.retainedDeleted).toBe(0);
  });
});

describe('filters — Philippine calendar days, both ends included (TASK-038)', () => {
  it('includes 23:59:59 in Manila on the `to` day and excludes Manila midnight after it', async () => {
    const late = await requestWithHistory(
      USER_IDS.grace,
      // 23:59:59 on 10 Jan in Manila (UTC+8).
      [{ action: 'submitted', at: '2027-01-10T15:59:59Z', actorId: USER_IDS.grace }],
      { startDate: '2027-02-01' },
    );
    const nextDay = await requestWithHistory(
      USER_IDS.grace,
      // 00:00 on 11 Jan in Manila — still 10 Jan in UTC.
      [{ action: 'submitted', at: '2027-01-10T16:00:00Z', actorId: USER_IDS.grace }],
      { startDate: '2027-02-02' },
    );
    const ids = async (query: { from?: string; to?: string }) =>
      (await getAuditReport({ userId: USER_IDS.grace, ...query }, {}, sql)).entries.map(
        (entry) => entry.leaveRequestId,
      );

    const upToTenth = await ids({ to: '2027-01-10' });
    expect(upToTenth).toContain(late);
    expect(upToTenth).not.toContain(nextDay);

    const fromEleventh = await ids({ from: '2027-01-11' });
    expect(fromEleventh).toContain(nextDay);
    expect(fromEleventh).not.toContain(late);

    expect(await ids({ from: '2027-01-10', to: '2027-01-10' })).toEqual([late]);
  });

  it('AC2: a decision at 07:00 on the 1st in Manila is on the 1st, though UTC says the 31st', async () => {
    const early = await requestWithHistory(
      USER_IDS.grace,
      [
        { action: 'submitted', at: '2027-03-20T02:00:00Z', actorId: USER_IDS.grace },
        { action: 'approved', at: '2027-03-31T23:00:00Z', actorId: USER_IDS.sofia },
      ],
      { startDate: '2027-04-12' },
    );
    const actions = async (query: { from?: string; to?: string }) =>
      (await getAuditReport({ userId: USER_IDS.grace, ...query }, {}, sql)).entries
        .filter((entry) => entry.leaveRequestId === early)
        .map((entry) => entry.action);
    expect(await actions({ from: '2027-04-01', to: '2027-04-01' })).toEqual(['approved']);
    expect(await actions({ from: '2027-03-31', to: '2027-03-31' })).toEqual([]);
    expect(await actions({ from: '2027-04-01', to: '2027-04-30' })).toEqual(['approved']);
  });

  it('across all employees, a date range keeps every matching entry', async () => {
    const report = await getAuditReport({ from: '2026-11-01', to: '2026-11-30' }, {}, sql);
    const expected = auditLog.filter(
      (entry) =>
        manilaDay(entry.occurredAt) >= '2026-11-01' &&
        manilaDay(entry.occurredAt) <= '2026-11-30' &&
        entry.leaveRequestId !== deletedRequest.id,
    );
    expect(report.total).toBe(expected.length);
    expect(new Set(report.entries.map((e) => e.employee.id)).size).toBeGreaterThan(1);
  });
});

describe('the earliest date the filters accept', () => {
  it('runs with 0001-01-01 (year 0000 is rejected before it reaches Postgres)', async () => {
    const report = await getAuditReport({ from: '0001-01-01', to: '0001-12-31' }, {}, sql);
    expect(report).toEqual({
      entries: [],
      total: 0,
      first: 0,
      nextCursor: null,
      retainedDeleted: 0,
    });
  });
});

describe('pages (TASK-024, #22) — every record reachable, none twice', () => {
  async function walk(query: Parameters<typeof getAuditReport>[0], limit: number) {
    const pages: Awaited<ReturnType<typeof getAuditReport>>[] = [];
    let cursor: string | null = null;
    do {
      const page = await getAuditReport(
        query,
        { limit, cursor: cursor ? decodeCursor(cursor)! : undefined },
        sql,
      );
      pages.push(page);
      cursor = page.nextCursor;
    } while (cursor && pages.length < 500);
    return pages;
  }

  it('walks the whole report a page at a time, in order, with positions and one total', async () => {
    const all = await getAuditReport({}, { limit: 100 }, sql);
    const pages = await walk({}, 3);
    const ids = pages.flatMap((page) => page.entries.map((entry) => entry.id));
    expect(ids).toEqual(all.entries.map((entry) => entry.id));
    expect(new Set(ids).size).toBe(all.total);
    let position = 1;
    for (const page of pages) {
      expect(page.total).toBe(all.total);
      expect(page.first).toBe(position);
      position += page.entries.length;
    }
  });

  it('keeps the filters on every page', async () => {
    const all = await getAuditReport({ userId: USER_IDS.maya }, { limit: 100 }, sql);
    const pages = await walk({ userId: USER_IDS.maya }, 2);
    expect(pages.flatMap((page) => page.entries.map((entry) => entry.id))).toEqual(
      all.entries.map((entry) => entry.id),
    );
    expect(
      pages.flatMap((page) => page.entries).every((e) => e.employee.id === USER_IDS.maya),
    ).toBe(true);
  });

  it('pages one record at a time across identical and microsecond-apart times', async () => {
    // Three records at the same microsecond and two a microsecond apart, in an old year of their
    // own (the id breaks the tie). postgres.js would round a timestamp parameter to milliseconds —
    // the cursor is compared as text, so none of these is skipped.
    const [request] = await sql<[{ id: string }]>`
      select id from leave_requests where user_id = ${USER_IDS.maya} and not is_deleted limit 1`;
    await sql`
      insert into audit_log (leave_request_id, actor_id, action, occurred_at)
      select ${request.id}, ${USER_IDS.maya}, 'submitted',
             case when n <= 3 then timestamptz '2001-06-01 10:00:00.123456+00'
                  else timestamptz '2001-06-01 09:00:00.000001+00' + (n - 4) * interval '1 microsecond' end
      from generate_series(1, 5) n`;
    const query = { from: '2001-01-01', to: '2001-12-31' };
    const pages = await walk(query, 1);
    const ids = pages.flatMap((page) => page.entries.map((entry) => entry.id));
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
    expect(ids).toEqual((await getAuditReport(query, {}, sql)).entries.map((entry) => entry.id));
  });

  it('reports an empty result as 0 with no next page', async () => {
    const none = await getAuditReport({ from: '2040-01-01' }, {}, sql);
    expect(none).toEqual({
      entries: [],
      total: 0,
      first: 0,
      nextCursor: null,
      retainedDeleted: 0,
    });
  });
});

describe('getOrgStats — the HR dashboard panel (#27)', () => {
  it('counts the organisation, ignoring soft-deleted requests', async () => {
    const stats = await getOrgStats(new Date('2026-11-26T12:00:00Z'), sql);
    const [direct] = await sql<
      [{ headcount: number; pending: number; decided: number; audit: number }]
    >`
      select
        (select count(*) from users)::int as headcount,
        (select count(*) from leave_requests where status = 'pending' and not is_deleted)::int
          as pending,
        (select count(*) from leave_requests
          where status in ('approved', 'rejected') and not is_deleted
            -- November in Manila: 1 Nov 00:00 to 1 Dec 00:00 at UTC+8.
            and decided_at >= '2026-10-31T16:00:00Z' and decided_at < '2026-11-30T16:00:00Z')::int
          as decided,
        (select count(*) from audit_log a join leave_requests r on r.id = a.leave_request_id
          where not r.is_deleted)::int as audit`;
    expect(stats).toEqual({
      headcount: direct.headcount,
      pending: direct.pending,
      decidedThisMonth: direct.decided,
      auditEntries: direct.audit,
    });
    // The soft-deleted pending request is not counted.
    const [{ all }] = await sql<[{ all: number }]>`
      select count(*)::int as all from leave_requests where status = 'pending'`;
    expect(stats.pending).toBe(all - 1);
    expect(stats.auditEntries).toBe((await getAuditReport({}, {}, sql)).total);
  });

  it('AC3: uses the Manila month of `now` — a decision at 01:00 on 1 Nov there is November’s', async () => {
    // Seeded decisions: 2 Jul, 21 Sep, 8 Oct, 2 Nov and 23 Nov 2026 (plus rows added above).
    const before = {
      october: (await getOrgStats(new Date('2026-10-15T00:00:00Z'), sql)).decidedThisMonth,
      november: (await getOrgStats(new Date('2026-11-15T00:00:00Z'), sql)).decidedThisMonth,
    };
    expect(before.october).toBe(
      activeRequests.filter(
        (request) => request.decidedAt && manilaDay(request.decidedAt).startsWith('2026-10'),
      ).length,
    );
    // 31 Oct 17:00 UTC is 1 Nov 01:00 in Manila.
    await requestWithHistory(
      USER_IDS.grace,
      [
        { action: 'submitted', at: '2026-10-30T02:00:00Z', actorId: USER_IDS.grace },
        { action: 'approved', at: '2026-10-31T17:00:00Z', actorId: USER_IDS.sofia },
      ],
      { startDate: '2027-05-10' },
    );
    expect((await getOrgStats(new Date('2026-10-15T00:00:00Z'), sql)).decidedThisMonth).toBe(
      before.october,
    );
    expect((await getOrgStats(new Date('2026-11-15T00:00:00Z'), sql)).decidedThisMonth).toBe(
      before.november + 1,
    );
    // "Now" just after Manila midnight on 1 Nov (still 31 Oct in UTC) is already November.
    expect((await getOrgStats(new Date('2026-10-31T16:30:00Z'), sql)).decidedThisMonth).toBe(
      before.november + 1,
    );
  });
});

describe('directory and policies', () => {
  it('lists every employee by name, and finds one by ID', async () => {
    const employees = await listEmployees(sql);
    expect(employees.map((e) => e.name)).toEqual(
      users.map((user) => user.name).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    expect(await getEmployee(USER_IDS.maya, sql)).toEqual({
      id: USER_IDS.maya,
      name: 'Maya Santos',
      left: false, // still on the staff list (TASK-020)
    });
    expect(await getEmployee('00000000-0000-4000-8000-00000000beef', sql)).toBeNull();
  });

  it('shows each policy, null where none is assigned (#21), and every leave type', async () => {
    await sql`
      delete from leave_policies
      where user_id = ${USER_IDS.hannah} and leave_type_id = ${LEAVE_TYPE_IDS.sick}`;
    const { rows, leaveTypes } = await getPolicyTable(sql);

    expect(leaveTypes.map((type) => type.id)).toEqual([
      LEAVE_TYPE_IDS.vacation,
      LEAVE_TYPE_IDS.sick,
      LEAVE_TYPE_IDS.unpaid,
      LEAVE_TYPE_IDS.cto, // listed, never editable: the editor shows tracked types only (TASK-045)
    ]);
    const hannah = rows.find((row) => row.user.id === USER_IDS.hannah)!;
    expect(hannah.accruals).toEqual({
      [LEAVE_TYPE_IDS.vacation]: 1.25,
      [LEAVE_TYPE_IDS.sick]: null,
      [LEAVE_TYPE_IDS.unpaid]: null,
      [LEAVE_TYPE_IDS.cto]: null,
    });
    const maya = rows.find((row) => row.user.id === USER_IDS.maya)!;
    expect(maya).toMatchObject({
      managerName: 'Daniel Okafor',
      accruals: { [LEAVE_TYPE_IDS.vacation]: 1.25, [LEAVE_TYPE_IDS.sick]: 0.83 },
    });
    expect(rows.find((row) => row.user.id === USER_IDS.priya)?.managerName).toBeNull();
  });
});
