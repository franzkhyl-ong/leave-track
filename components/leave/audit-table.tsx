import { FileSearch } from 'lucide-react';
import { LeaveTypeTag } from '@/components/leave/leave-type-tag';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ResponsiveTable, type Column } from '@/components/ui/responsive-table';
import { Skeleton } from '@/components/ui/skeleton';
import {
  AUDIT_ACTION_LABELS,
  ROLE_LABELS,
  type AuditAction,
  type AuditEntryView,
} from '@/lib/types/domain';
import { formatDateRange, formatDateTime } from '@/lib/utils/dates';
import { formatNumber } from '@/lib/utils/format';

const ACTION_VARIANT: Record<AuditAction, BadgeProps['variant']> = {
  submitted: 'info',
  approved: 'success',
  rejected: 'danger',
};

const columns: Column<AuditEntryView>[] = [
  {
    key: 'occurred',
    header: 'When',
    primary: true,
    cell: (row) => (
      <time dateTime={row.occurredAt} className="text-sm whitespace-nowrap tabular-nums">
        {formatDateTime(row.occurredAt)}
      </time>
    ),
  },
  { key: 'employee', header: 'Employee', cell: (row) => row.employee.name },
  {
    key: 'request',
    header: 'Request',
    cell: (row) => (
      <span className="inline-flex flex-wrap items-center justify-end gap-x-2 md:justify-start">
        <LeaveTypeTag name={row.request.leaveType.name} />
        <span className="text-fg-muted">
          {formatDateRange(row.request.startDate, row.request.endDate)}
        </span>
      </span>
    ),
  },
  {
    key: 'action',
    header: 'Action',
    cell: (row) => (
      <Badge variant={ACTION_VARIANT[row.action]}>{AUDIT_ACTION_LABELS[row.action]}</Badge>
    ),
  },
  {
    key: 'actor',
    // The role is the person's role today, not necessarily when they acted (backlog #34).
    header: 'By (current role)',
    cell: (row) => (
      <span>
        {row.actor.name}
        <span className="ml-1 text-fg-muted">({ROLE_LABELS[row.actor.role]})</span>
      </span>
    ),
  },
];

/** "12 records", or "Showing the newest 500 of 1,234 records" when the report is capped. */
export function formatRecordCount(shown: number, total: number): string {
  const noun = total === 1 ? 'record' : 'records';
  return shown < total
    ? `Showing the newest ${formatNumber(shown)} of ${formatNumber(total)} ${noun}`
    : `${formatNumber(total)} ${noun}`;
}

interface AuditReportNotesProps {
  truncated?: boolean;
  retainedDeleted?: number;
}

/** What the report leaves out: older entries past the cap, and soft-deleted requests (US-05 AC2). */
export function AuditReportNotes({
  truncated = false,
  retainedDeleted = 0,
}: AuditReportNotesProps) {
  if (!truncated && retainedDeleted === 0) return null;
  return (
    <div className="flex flex-col gap-1 border-t border-border px-4 py-3 text-sm text-fg-muted md:px-6">
      {truncated ? <p>Only the newest records are shown — narrow by employee or dates.</p> : null}
      {retainedDeleted > 0 ? (
        <p>
          {retainedDeleted === 1
            ? '1 deleted request is kept on record but left out of this report.'
            : `${formatNumber(retainedDeleted)} deleted requests are kept on record but left out of this report.`}
        </p>
      ) : null}
    </div>
  );
}

interface AuditTableProps extends AuditReportNotesProps {
  entries: AuditEntryView[];
  isLoading?: boolean;
  error?: string | null;
}

export function AuditTable({
  entries,
  isLoading = false,
  error = null,
  truncated,
  retainedDeleted,
}: AuditTableProps) {
  if (error) {
    return (
      <div className="p-4 md:p-6">
        <Alert variant="error" title="Couldn’t run the report">
          {error}
        </Alert>
      </div>
    );
  }
  if (isLoading) {
    return (
      <div className="flex flex-col gap-3 p-4 md:p-6" aria-busy="true">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-9 w-full" />
        ))}
      </div>
    );
  }
  if (entries.length === 0) {
    return (
      <>
        <EmptyState
          icon={FileSearch}
          title="No matching records"
          description="Try a different employee or a wider date range."
        />
        <AuditReportNotes retainedDeleted={retainedDeleted} />
      </>
    );
  }
  return (
    <>
      <ResponsiveTable
        caption="Leave decision audit trail"
        columns={columns}
        rows={entries}
        getRowKey={(row) => row.id}
      />
      <AuditReportNotes truncated={truncated} retainedDeleted={retainedDeleted} />
    </>
  );
}
