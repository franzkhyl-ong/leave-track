import { Check, Pencil, SlidersHorizontal } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ResponsiveTable, type Column } from '@/components/ui/responsive-table';
import { Skeleton } from '@/components/ui/skeleton';
import { ROLE_LABELS, type LeaveType, type PolicyRow } from '@/lib/types/domain';
import { formatNumber } from '@/lib/utils/format';

/** A monthly rate's yearly equivalent (TASK-042): what HR thinks in, from what accrual uses. */
export function perYear(monthly: number): string {
  const days = Math.round(monthly * 12 * 100) / 100;
  return `= ${formatNumber(days)} ${days === 1 ? 'day' : 'days'} a year`;
}

interface PolicyTableProps {
  rows: PolicyRow[];
  leaveTypes: LeaveType[];
  isLoading?: boolean;
  error?: string | null;
  /** HR editing (TASK-022): a checkbox per person, for setting one rate for many at once. */
  selection?: { selected: ReadonlySet<string>; onToggle: (userId: string) => void };
  /** HR editing (TASK-022): an Edit button per person. */
  onEdit?: (row: PolicyRow) => void;
}

export function PolicyTable({
  rows,
  leaveTypes,
  isLoading = false,
  error = null,
  selection,
  onEdit,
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
        <span className="flex items-center gap-2">
          {selection ? (
            // The native checkbox fills the whole 40px target; the visible box is drawn beside it.
            <label className="relative -ml-2 flex size-10 shrink-0 cursor-pointer items-center justify-center">
              <input
                type="checkbox"
                checked={selection.selected.has(row.user.id)}
                onChange={() => selection.onToggle(row.user.id)}
                aria-label={`Select ${row.user.name}`}
                className="peer absolute inset-0 size-10 cursor-pointer appearance-none rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              />
              <span
                aria-hidden
                className="pointer-events-none flex size-5 items-center justify-center rounded border-2 border-border-strong bg-surface text-primary-fg peer-checked:border-primary peer-checked:bg-primary peer-hover:border-primary peer-checked:[&>svg]:opacity-100"
              >
                <Check className="size-3.5 opacity-0" strokeWidth={3} />
              </span>
            </label>
          ) : null}
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium text-fg">{row.user.name}</span>
            <span className="truncate text-xs font-normal text-fg-muted">{row.user.email}</span>
          </span>
          {onEdit ? (
            <Button
              variant="ghost"
              leftIcon={<Pencil aria-hidden />}
              onClick={() => onEdit(row)}
              aria-label={`Edit ${row.user.name}’s rates`}
            >
              {/* Icon only in the table layout up to 1280px, so the row fits (TASK-022). */}
              <span className="md:max-xl:sr-only">Edit</span>
            </Button>
          ) : null}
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
    // Only types with a monthly rate: Unpaid never has one, so a column of "Not tracked" (one per
    // person, 800 in a real org) says nothing (TASK-026). The page says it once instead.
    ...leaveTypes
      .filter((type) => type.tracksBalance)
      .map((type): Column<PolicyRow> => ({
        key: type.id,
        header: `${type.name} / month`,
        align: 'right',
        cell: (row) => {
          const accrual = row.accruals[type.id];
          return accrual === null || accrual === undefined ? (
            <span className="text-fg-muted">No policy assigned</span>
          ) : (
            <span className="inline-flex flex-col items-end">
              <span className="tabular-nums">{formatNumber(accrual)} d</span>
              <span className="text-xs text-fg-muted tabular-nums">{perYear(accrual)}</span>
            </span>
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
