import { csvRow } from '@/lib/export/csv';
import {
  AUDIT_ACTION_LABELS,
  ROLE_LABELS,
  STATUS_LABELS,
  type AuditEntryView,
  type ISODate,
} from '@/lib/types/domain';
import { formatISOInAppZone } from '@/lib/utils/dates';
import { type AuditQuery } from '@/lib/validation/audit';

/**
 * The audit report as CSV rows (TASK-037): the columns the screen shows, plus the IDs Legal can
 * cite. Times are Philippine time with the offset (TASK-038); leave dates are calendar dates as
 * they are. The role is the person's current role, as on screen (backlog #34).
 */

export const AUDIT_CSV_HEADER = csvRow([
  'Occurred at (PHT, UTC+08:00)',
  'Action',
  'By',
  "By's current role",
  'Employee',
  'Leave type',
  'Start date',
  'End date',
  'Request status',
  'Decided by',
  'Decided at (PHT, UTC+08:00)',
  'Request ID',
  'Entry ID',
]);

export function auditCsvRow(entry: AuditEntryView): string {
  return csvRow([
    formatISOInAppZone(entry.occurredAt),
    AUDIT_ACTION_LABELS[entry.action],
    entry.actor.name,
    ROLE_LABELS[entry.actor.role],
    entry.employee.name,
    entry.request.leaveType.name,
    entry.request.startDate,
    entry.request.endDate,
    STATUS_LABELS[entry.request.status],
    entry.request.decider?.name ?? null,
    entry.request.decidedAt ? formatISOInAppZone(entry.request.decidedAt) : null,
    entry.request.id,
    entry.id,
  ]);
}

/**
 * "leavetrack-audit_2026-11-01_to_2026-11-30.csv" — the dates only: a name never goes in a
 * filename (it ends up in download folders, browser history and logs).
 */
export function auditCsvFilename(query: AuditQuery, today: ISODate): string {
  const range = `${query.from ?? 'all'}_to_${query.to ?? today}`;
  return `leavetrack-audit_${range}${query.userId ? '_one-employee' : ''}.csv`;
}
