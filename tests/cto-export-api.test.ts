// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { USER_IDS } from '@/lib/mock/fixtures';
import { type CtoAuditEntry } from '@/lib/types/domain';

/**
 * GET /api/audit/cto-export (TASK-048): HR only, the export limit, the filters, and a CSV of the CTO
 * record. Which rows, in which order, is SQL (tests/db/cto-spend); the batches are a stub here.
 */

const cookieJar = vi.hoisted(() => ({ role: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'lt_session' && cookieJar.role ? { name, value: cookieJar.role } : undefined,
  }),
}));
const batches = vi.hoisted(() => ({ value: [] as CtoAuditEntry[][] }));
const ctoAuditInBatches = vi.hoisted(() =>
  vi.fn(async function* () {
    for (const batch of batches.value) yield batch;
  }),
);
vi.mock('@/lib/data/cto-audit', () => ({ ctoAuditInBatches }));
const claimApiRequest = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/rate-limits', () => ({ claimApiRequest }));
vi.mock('@/lib/data/sessions', async () => ({
  findSession: (await import('./support/fake-sessions')).findSessionByRole,
}));
const { GET } = await import('@/app/api/audit/cto-export/route');

const entry = (fields: Partial<CtoAuditEntry> = {}): CtoAuditEntry => ({
  id: '00000000-0000-4000-8000-000000000c01',
  kind: 'granted',
  employee: { id: USER_IDS.maya, name: 'Maya Santos' },
  days: 1,
  workedOn: '2026-11-30',
  expiresOn: '2027-02-28',
  reason: 'Worked the holiday',
  decisionReason: null,
  by: { id: USER_IDS.daniel, name: 'Daniel Okafor', role: 'manager' },
  occurredAt: '2026-12-01T01:30:00.000Z',
  ...fields,
});
const get = (query = '') =>
  GET(new NextRequest(`http://localhost:3000/api/audit/cto-export${query}`), {
    params: Promise.resolve({}),
  });

beforeEach(() => {
  cookieJar.role = 'hr_admin';
  batches.value = [];
  ctoAuditInBatches.mockClear();
  claimApiRequest.mockReset().mockResolvedValue(undefined);
});

describe('GET /api/audit/cto-export', () => {
  it.each(['employee', 'manager'])('403 for a %s, before the limit or any read', async (role) => {
    cookieJar.role = role;
    expect((await get()).status).toBe(403);
    expect(claimApiRequest).not.toHaveBeenCalled();
    expect(ctoAuditInBatches).not.toHaveBeenCalled();
  });

  it('a bad filter is a 400 that spends no export', async () => {
    expect((await get('?from=2026-12-02&to=2026-12-01')).status).toBe(400);
    expect(claimApiRequest).not.toHaveBeenCalled();
  });

  it('streams the CSV: BOM, header, rows in PHT, formulas defused, dates-only filename', async () => {
    batches.value = [
      [
        entry(),
        entry({
          id: 'x',
          kind: 'claim_rejected',
          expiresOn: null,
          reason: '=cmd',
          decisionReason: 'No',
        }),
      ],
    ];
    const response = await get(`?userId=${USER_IDS.maya}&from=2026-11-01`);
    expect(response.status).toBe(200);
    expect(claimApiRequest).toHaveBeenCalledWith(USER_IDS.priya, 'export');
    expect(response.headers.get('content-disposition')).toMatch(
      /^attachment; filename="leavetrack-cto_2026-11-01_to_\d{4}-\d{2}-\d{2}_one-employee\.csv"$/,
    );
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = new TextDecoder().decode(bytes.slice(3)).split('\r\n');
    expect(lines[0]).toMatch(/^"When \(PHT, UTC\+08:00\)","What","Employee","Days"/);
    expect(lines[1]).toMatch(
      /^"2026-12-01T09:30:00\+08:00","Credited","Maya Santos","1","2026-11-30","2027-02-28"/,
    );
    expect(lines[2]).toContain('"Claim rejected"');
    expect(lines[2]).toContain(`"'=cmd"`);
  });
});
