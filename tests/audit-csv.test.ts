// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { AUDIT_CSV_HEADER, auditCsvFilename, auditCsvRow } from '@/lib/export/audit-csv';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type AuditEntryView } from '@/lib/types/domain';

/** TASK-037 — one audit entry as one CSV row, and the file's name. */

const entry = (fields: Partial<AuditEntryView> = {}): AuditEntryView => ({
  id: '00000000-0000-4000-8000-000000000501',
  leaveRequestId: '00000000-0000-4000-8000-000000000401',
  actorId: USER_IDS.daniel,
  action: 'approved',
  occurredAt: '2026-11-30T17:15:00.000Z',
  actor: { id: USER_IDS.daniel, name: 'Daniel Okafor', role: 'manager' },
  employee: { id: USER_IDS.maya, name: 'Maya Santos' },
  request: {
    id: '00000000-0000-4000-8000-000000000401',
    startDate: '2026-12-31',
    endDate: '2027-01-02',
    status: 'approved',
    decidedBy: USER_IDS.daniel,
    decidedAt: '2026-11-30T17:15:00.000Z',
    leaveType: { id: LEAVE_TYPE_IDS.vacation, name: 'Vacation', tracksBalance: true },
    decider: { id: USER_IDS.daniel, name: 'Daniel Okafor' },
  },
  ...fields,
});

describe('audit CSV', () => {
  it('names every column, with the time zone and the role caveat in the header', () => {
    expect(AUDIT_CSV_HEADER).toBe(
      '"Occurred at (PHT, UTC+08:00)","Action","By","By\'s current role","Employee","Leave type",' +
        '"Start date","End date","Request status","Decided by","Decided at (PHT, UTC+08:00)",' +
        '"Request ID","Entry ID"\r\n',
    );
  });

  it('writes a decision: Philippine times with the offset, leave dates as they are (AC3)', () => {
    expect(auditCsvRow(entry())).toBe(
      '"2026-12-01T01:15:00+08:00","Approved","Daniel Okafor","Manager","Maya Santos","Vacation",' +
        '"2026-12-31","2027-01-02","Approved","Daniel Okafor","2026-12-01T01:15:00+08:00",' +
        '"00000000-0000-4000-8000-000000000401","00000000-0000-4000-8000-000000000501"\r\n',
    );
  });

  it('writes a cancellation with no decider (TASK-036)', () => {
    const row = auditCsvRow(
      entry({
        action: 'cancelled',
        actor: { id: USER_IDS.maya, name: 'Maya Santos', role: 'employee' },
        request: {
          ...entry().request,
          status: 'cancelled',
          decidedBy: null,
          decidedAt: null,
          decider: null,
        },
      }),
    );
    expect(row).toContain('"Cancelled","Maya Santos","Employee"');
    expect(row).toContain('"Cancelled","",""');
  });

  it('defuses a formula-like name from the staff import (AC2, #49)', () => {
    const row = auditCsvRow(
      entry({ employee: { id: USER_IDS.maya, name: '=HYPERLINK("https://x.example","ok")' } }),
    );
    expect(row).toContain(`"'=HYPERLINK(""https://x.example"",""ok"")"`);
  });

  it('names the file by its dates — never a person', () => {
    expect(auditCsvFilename({ from: '2026-11-01', to: '2026-11-30' }, '2026-12-07')).toBe(
      'leavetrack-audit_2026-11-01_to_2026-11-30.csv',
    );
    expect(auditCsvFilename({}, '2026-12-07')).toBe('leavetrack-audit_all_to_2026-12-07.csv');
    expect(auditCsvFilename({ userId: USER_IDS.maya }, '2026-12-07')).toBe(
      'leavetrack-audit_all_to_2026-12-07_one-employee.csv',
    );
  });
});
