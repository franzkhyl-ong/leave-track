import { Check, Gift, X } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ResponsiveTable, type Column } from '@/components/ui/responsive-table';
import { Skeleton } from '@/components/ui/skeleton';
import { CTO_KIND_LABELS } from '@/lib/export/cto-csv';
import { ROLE_LABELS, type CtoAuditEntry } from '@/lib/types/domain';
import { formatDate, formatDateTime } from '@/lib/utils/dates';
import { formatNumber } from '@/lib/utils/format';

/** HR's CTO record (TASK-048): credits and rejected claims, newest first. Data via props. */

const KIND: Record<CtoAuditEntry['kind'], { variant: BadgeProps['variant']; icon: typeof Check }> =
  {
    granted: { variant: 'success', icon: Gift },
    claim_approved: { variant: 'success', icon: Check },
    claim_rejected: { variant: 'danger', icon: X },
  };

const columns: Column<CtoAuditEntry>[] = [
  {
    key: 'when',
    header: 'When',
    primary: true,
    cell: (entry) => (
      <time dateTime={entry.occurredAt} className="text-sm whitespace-nowrap tabular-nums">
        {formatDateTime(entry.occurredAt)}
      </time>
    ),
  },
  { key: 'employee', header: 'Employee', cell: (entry) => entry.employee.name },
  {
    key: 'what',
    header: 'What',
    cell: (entry) => {
      const { variant, icon: Icon } = KIND[entry.kind];
      return (
        <Badge variant={variant}>
          <Icon aria-hidden />
          {CTO_KIND_LABELS[entry.kind]}
        </Badge>
      );
    },
  },
  {
    key: 'days',
    header: 'Days',
    align: 'right',
    cell: (entry) => <span className="tabular-nums">{formatNumber(entry.days)}</span>,
  },
  { key: 'worked', header: 'Day worked', cell: (entry) => formatDate(entry.workedOn) },
  {
    key: 'useBy',
    header: 'Use by',
    cell: (entry) =>
      entry.expiresOn ? formatDate(entry.expiresOn) : <span className="text-fg-muted">—</span>,
  },
  {
    key: 'reason',
    header: 'Reason',
    className: 'max-w-xs',
    cell: (entry) => (
      <span className="text-fg-muted">
        {entry.reason}
        {entry.decisionReason ? ` · Rejected: “${entry.decisionReason}”` : null}
      </span>
    ),
  },
  {
    key: 'by',
    // The role is the person's role today, as in the audit report (backlog #34).
    header: 'By (current role)',
    cell: (entry) => (
      <span>
        {entry.by.name} <span className="text-fg-muted">({ROLE_LABELS[entry.by.role]})</span>
      </span>
    ),
  },
];

interface CtoAuditTableProps {
  entries: CtoAuditEntry[];
  isLoading?: boolean;
  error?: string | null;
}

export function CtoAuditTable({ entries, isLoading = false, error = null }: CtoAuditTableProps) {
  if (error) {
    return (
      <Alert variant="error" title="Couldn’t load the CTO record" className="m-4">
        {error}
      </Alert>
    );
  }
  if (isLoading) {
    return (
      <div role="status" aria-busy="true" className="flex flex-col gap-2 p-4">
        <span className="sr-only">Loading the CTO record…</span>
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-10 w-full" />
        ))}
      </div>
    );
  }
  if (entries.length === 0) {
    return (
      <EmptyState
        icon={Gift}
        title="No CTO credits or claims match"
        description="Credits granted, claims approved and claims rejected appear here."
      />
    );
  }
  return (
    <ResponsiveTable
      caption="CTO credits and rejected claims, newest first"
      columns={columns}
      rows={entries}
      getRowKey={(entry) => entry.id}
    />
  );
}
