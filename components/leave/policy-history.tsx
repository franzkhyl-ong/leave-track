import { History } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ResponsiveTable, type Column } from '@/components/ui/responsive-table';
import { Skeleton } from '@/components/ui/skeleton';
import { type PolicyChange } from '@/lib/types/domain';
import { formatDateTime } from '@/lib/utils/dates';
import { formatNumber } from '@/lib/utils/format';

interface PolicyHistoryProps {
  changes: PolicyChange[];
  isLoading?: boolean;
  error?: string | null;
}

const rate = (value: number | null) => (value === null ? 'none' : `${formatNumber(value)} d`);

/** Recent changes to monthly accrual rates (TASK-022 AC2) — a permanent record, newest first. */
export function PolicyHistory({ changes, isLoading = false, error = null }: PolicyHistoryProps) {
  if (error) {
    return (
      <div className="p-4 md:p-6">
        <Alert variant="error" title="Couldn’t load recent changes">
          {error}
        </Alert>
      </div>
    );
  }
  if (isLoading) {
    return (
      <div className="flex flex-col gap-3 p-4 md:p-6" aria-busy="true">
        {Array.from({ length: 3 }, (_, index) => (
          <Skeleton key={index} className="h-9 w-full" />
        ))}
      </div>
    );
  }
  if (changes.length === 0) {
    return (
      <EmptyState
        icon={History}
        title="No changes yet"
        description="Every rate change — by HR or by a staff import — is listed here."
      />
    );
  }

  const columns: Column<PolicyChange>[] = [
    {
      key: 'change',
      header: 'Change',
      primary: true,
      cell: (change) => (
        <span>
          {change.employee.name} · {change.leaveTypeName}:{' '}
          <span className="tabular-nums">
            {rate(change.oldRate)} → {rate(change.newRate)}
          </span>
        </span>
      ),
    },
    { key: 'by', header: 'By', cell: (change) => change.changedBy.name },
    {
      key: 'when',
      header: 'When',
      cell: (change) => <span className="tabular-nums">{formatDateTime(change.changedAt)}</span>,
    },
    {
      key: 'source',
      header: 'How',
      cell: (change) => <Badge>{change.source === 'import' ? 'Staff import' : 'Edited'}</Badge>,
    },
  ];

  return (
    <ResponsiveTable
      caption="Recent changes to monthly accrual rates"
      columns={columns}
      rows={changes}
      getRowKey={(change) => change.id}
    />
  );
}
