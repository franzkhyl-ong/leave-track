import type postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditEntriesInBatches, getAuditReport } from '@/lib/data/audit';
import { leaveRequests, USER_IDS } from '@/lib/mock/fixtures';
import { type AuditEntryView } from '@/lib/types/domain';
import { type AuditQuery } from '@/lib/validation/audit';
import { decodeCursor } from '@/lib/validation/pagination';
import { createTestDatabase, type TestDatabase } from '../support/test-db';

/**
 * TASK-037 AC4 — the CSV export reads exactly what the audit report shows, a batch at a time,
 * against real Postgres (seeded from the fixtures, which include a cancellation and a
 * soft-deleted request).
 */

let db: TestDatabase;
let sql: postgres.Sql;

beforeAll(async () => {
  db = await createTestDatabase();
  sql = db.sql;
  await db.applySeed();
}, 60_000);

afterAll(async () => {
  await db?.drop();
});

async function exported(query: AuditQuery, batchSize: number) {
  const batches: AuditEntryView[][] = [];
  for await (const batch of auditEntriesInBatches(query, { batchSize }, sql)) batches.push(batch);
  return batches;
}

/** Every entry the screen shows for `query`, page after page. */
async function onScreen(query: AuditQuery) {
  const entries: AuditEntryView[] = [];
  let cursor;
  for (;;) {
    const page = await getAuditReport(query, { limit: 4, cursor }, sql);
    entries.push(...page.entries);
    if (!page.nextCursor) return entries;
    cursor = decodeCursor(page.nextCursor) ?? undefined;
  }
}

describe('auditEntriesInBatches (TASK-037)', () => {
  it('visits every entry the report shows exactly once, in its order, across batch edges', async () => {
    const batches = await exported({}, 3);
    const all = batches.flat();
    expect(batches.slice(0, -1).every((batch) => batch.length === 3)).toBe(true);
    expect(batches.at(-1)!.length).toBeGreaterThan(0);
    expect(batches.at(-1)!.length).toBeLessThanOrEqual(3);
    expect(new Set(all.map((entry) => entry.id)).size).toBe(all.length);
    expect(all).toEqual(await onScreen({}));
  });

  it('keeps the report’s filters: one employee, Philippine days (TASK-038)', async () => {
    const query = { userId: USER_IDS.maya, from: '2026-07-01', to: '2026-11-30' };
    const all = (await exported(query, 2)).flat();
    expect(all.length).toBeGreaterThan(1);
    expect(all.every((entry) => entry.employee.id === USER_IDS.maya)).toBe(true);
    expect(all).toEqual(await onScreen(query));
  });

  it('includes cancellations and leaves soft-deleted requests out, like the screen (decision 4a)', async () => {
    const all = (await exported({}, 500)).flat();
    expect(all.some((entry) => entry.action === 'cancelled')).toBe(true);
    const deleted = leaveRequests.find((request) => request.isDeleted)!;
    expect(all.some((entry) => entry.request.id === deleted.id)).toBe(false);
  });

  it('yields nothing when nothing matches — the file is the header alone', async () => {
    expect(await exported({ from: '2040-01-01' }, 3)).toEqual([]);
  });
});
