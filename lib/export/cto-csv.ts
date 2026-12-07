import { csvRow } from '@/lib/export/csv';
import { ROLE_LABELS, type CtoAuditEntry, type ISODate } from '@/lib/types/domain';
import { formatISOInAppZone } from '@/lib/utils/dates';
import { type AuditQuery } from '@/lib/validation/audit';

/**
 * HR's CTO record as CSV rows (TASK-048): the columns the screen shows, plus the IDs. Times are
 * Philippine time with the offset (TASK-038); days worked and use-by days are calendar dates.
 * Cells are defused against spreadsheet formulas by csvRow (TASK-037, #49).
 */

export const CTO_KIND_LABELS: Record<CtoAuditEntry['kind'], string> = {
  granted: 'Credited',
  claim_approved: 'Claim approved',
  claim_rejected: 'Claim rejected',
};

export const CTO_CSV_HEADER = csvRow([
  'When (PHT, UTC+08:00)',
  'What',
  'Employee',
  'Days',
  'Day worked',
  'Use by',
  'Reason',
  'Rejection reason',
  'By',
  "By's current role",
  'ID',
]);

export function ctoCsvRow(entry: CtoAuditEntry): string {
  return csvRow([
    formatISOInAppZone(entry.occurredAt),
    CTO_KIND_LABELS[entry.kind],
    entry.employee.name,
    entry.days,
    entry.workedOn,
    entry.expiresOn,
    entry.reason,
    entry.decisionReason,
    entry.by.name,
    ROLE_LABELS[entry.by.role],
    entry.id,
  ]);
}

/** "leavetrack-cto_2026-11-01_to_2026-11-30.csv" — dates only, never a name. */
export function ctoCsvFilename(query: AuditQuery, today: ISODate): string {
  const range = `${query.from ?? 'all'}_to_${query.to ?? today}`;
  return `leavetrack-cto_${range}${query.userId ? '_one-employee' : ''}.csv`;
}
