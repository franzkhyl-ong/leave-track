import { SlidersHorizontal } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ResponsiveTable, type Column } from '@/components/ui/responsive-table';
import { Skeleton } from '@/components/ui/skeleton';
import { ROLE_LABELS, type LeaveType, type PolicyRow } from '@/lib/types/domain';
import { formatNumber } from '@/lib/utils/format';

interface PolicyTableProps {
  rows: PolicyRow[];
  leaveTypes: LeaveType[];
  isLoading?: boolean;
  error?: string | null;
}

export function PolicyTable({
  rows,
  leaveTypes,
  isLoading = false,
  error = null,
}: PolicyTableProps) {
  if (error) {
    return (
      <div className="p-4 md:p-6">
        <Alert variant="error" title="Couldn’t load policies">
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
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={SlidersHorizontal}
        title="No policies configured"
        description="Assign accrual policies to employees to start tracking balances."
      />
    );
  }

  const columns: Column<PolicyRow>[] = [
    {
      key: 'employee',
      header: 'Employee',
      primary: true,
      cell: (row) => (
        <span className="flex flex-col">
          <span className="font-medium text-fg">{row.user.name}</span>
          <span className="text-xs font-normal text-fg-muted">{row.user.email}</span>
        </span>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      cell: (row) => <Badge>{ROLE_LABELS[row.user.role]}</Badge>,
    },
    {
      key: 'manager',
      header: 'Manager',
      cell: (row) => row.managerName ?? <span className="text-fg-muted">—</span>,
    },
    ...leaveTypes.map((type): Column<PolicyRow> => ({
      key: type.id,
      header: `${type.name} / month`,
      align: 'right',
      cell: (row) => {
        const accrual = row.accruals[type.id];
        return accrual === null || accrual === undefined ? (
          <span className="text-fg-muted">
            {type.tracksBalance ? 'No policy assigned' : 'Not tracked'}
          </span>
        ) : (
          <span className="tabular-nums">{formatNumber(accrual)} d</span>
        );
      },
    })),
  ];

  return (
    <ResponsiveTable
      caption="Leave accrual policies by employee"
      columns={columns}
      rows={rows}
      getRowKey={(row) => row.user.id}
    />
  );
}
