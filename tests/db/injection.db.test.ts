import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getAuditReport } from '@/lib/data/audit';
import { getMyRequests, submitLeaveRequest } from '@/lib/data/leave-requests';
import { previewStaffImport } from '@/lib/data/staff-import';
import { decideLeaveRequest } from '@/lib/data/team';
import { LEAVE_TYPE_IDS, USER_IDS, users } from '@/lib/mock/fixtures';
import { auditQuerySchema } from '@/lib/validation/audit';
import { decisionSchema } from '@/lib/validation/decision';
import { leaveRequestSchema } from '@/lib/validation/leave-request';
import { decodeCursor } from '@/lib/validation/pagination';
import { policyUpdateSchema } from '@/lib/validation/policies';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-028 AC2 — classic injection payloads through every input the API takes, against real
 * Postgres. Each must be refused by validation (a 400 at the route) or stored and read back as
 * the exact text it was — never run. Every query is parameterised; this proves it end to end.
 */

let db: TestDatabase;
let sql: postgres.Sql;

const PAYLOADS = [
  "' OR '1'='1",
  "'; DROP TABLE users; --",
  '1; SELECT pg_sleep(5); --',
  '") UNION SELECT email FROM users --',
  "$1 $$ \\x00 E'\\\\'",
  '<script>alert(1)</script>',
  '🙂 مرحبا ‮reversed‬',
];

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
  await db.applySeed();
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

async function tablesStillThere() {
  const [{ count }] = await sql<[{ count: number }]>`
    select count(*)::int as count from users`;
  expect(count).toBeGreaterThanOrEqual(users.length);
}

describe('free text is stored as text, byte for byte', () => {
  it('a leave request’s reason, and a rejection reason', async () => {
    let start = Date.parse('2031-01-06T00:00:00Z');
    for (const payload of PAYLOADS) {
      const day = new Date(start).toISOString().slice(0, 10);
      start += 7 * 86_400_000;
      const input = leaveRequestSchema.parse({
        leaveTypeId: LEAVE_TYPE_IDS.unpaid,
        startDate: day,
        endDate: day,
        reason: payload,
      });
      const began = Date.now();
      const { request } = await submitLeaveRequest(USER_IDS.maya, input, sql);
      expect(Date.now() - began).toBeLessThan(2_000); // nothing slept
      const decision = decisionSchema.parse({ decision: 'reject', reason: payload });
      await decideLeaveRequest({ id: USER_IDS.daniel, role: 'manager' }, request.id, decision, sql);
      const [row] = await sql<[{ reason: string; decisionReason: string }]>`
        select reason, decision_reason as "decisionReason" from leave_requests where id = ${request.id}`;
      expect(row).toEqual({ reason: payload.trim(), decisionReason: payload.trim() });
    }
    const { requests } = await getMyRequests(USER_IDS.maya, { limit: 100 }, sql);
    expect(requests.map((r) => r.reason)).toEqual(
      expect.arrayContaining(PAYLOADS.map((p) => p.trim())),
    );
    await tablesStillThere();
  });

  it('a staff list’s names are data, never SQL', async () => {
    const email = new Map(users.map((user) => [user.id, user.email]));
    const text = [
      'name,email,role,manager_email',
      ...users.map(
        (user) =>
          `${user.name},${user.email},${user.role},${user.managerId ? email.get(user.managerId) : ''}`,
      ),
      'Hugo Hale,hugo.hale@example.com,hr_admin,', // the import needs two HR admins
      `"'; DROP TABLE users; --",bobby@example.com,employee,daniel.okafor@example.com`,
    ].join('\n');
    const preview = await previewStaffImport(text, USER_IDS.priya, sql);
    expect(preview.valid).toBe(true);
    expect(JSON.stringify(preview)).toContain("'; DROP TABLE users; --");
    await tablesStillThere();
  });
});

describe('ids, dates, enums and cursors refuse anything that isn’t one', () => {
  it.each(PAYLOADS)(
    'refuses %j wherever an id, a date or a cursor is expected',
    async (payload) => {
      expect(auditQuerySchema.safeParse({ userId: payload }).success).toBe(false);
      expect(auditQuerySchema.safeParse({ from: payload }).success).toBe(false);
      expect(
        policyUpdateSchema.safeParse({
          changes: [
            { userId: payload, leaveTypeId: LEAVE_TYPE_IDS.vacation, rate: 1, expected: null },
          ],
        }).success,
      ).toBe(false);
      expect(decodeCursor(payload)).toBeNull();
      expect(
        leaveRequestSchema.safeParse({
          leaveTypeId: payload,
          startDate: '2031-01-06',
          endDate: '2031-01-06',
          reason: 'x',
        }).success,
      ).toBe(false);
    },
  );

  it('an audit report filtered by a real id still only sees that person', async () => {
    const query = auditQuerySchema.parse({ userId: USER_IDS.maya });
    const report = await getAuditReport(query, {}, sql);
    expect(report.entries.every((entry) => entry.employee.id === USER_IDS.maya)).toBe(true);
  });
});

describe('characters Postgres text can’t hold', () => {
  it('a NUL byte in free text is refused by validation, not a 500 from the database', async () => {
    const nul = leaveRequestSchema.safeParse({
      leaveTypeId: LEAVE_TYPE_IDS.unpaid,
      startDate: '2031-06-02',
      endDate: '2031-06-02',
      reason: 'before\u0000after',
    });
    expect(nul.success).toBe(false);
    expect(decisionSchema.safeParse({ decision: 'reject', reason: 'a\u0000b' }).success).toBe(
      false,
    );
  });
});
