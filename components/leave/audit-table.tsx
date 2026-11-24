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
    header: 'By',
    cell: (row) => (
      <span>
        {row.actor.name}
        <span className="ml-1 text-fg-muted">({ROLE_LABELS[row.actor.role]})</span>
      </span>
    ),
  },
];

interface AuditTableProps {
  entries: AuditEntryView[];
  isLoading?: boolean;
  error?: string | null;
}

export function AuditTable({ entries, isLoading = false, error = null }: AuditTableProps) {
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
      <EmptyState
        icon={FileSearch}
        title="No matching records"
        description="Try a different employee or a wider date range."
      />
    );
  }
  return (
    <ResponsiveTable
      caption="Leave decision audit trail"
      columns={columns}
      rows={entries}
      getRowKey={(row) => row.id}
    />
  );
}
