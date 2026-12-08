import { CalendarPlus, ListChecks } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode } from 'react';
import { CancelRequest } from '@/components/leave/cancel-request';
import { LeaveTypeTag } from '@/components/leave/leave-type-tag';
import { StatusBadge } from '@/components/leave/status-badge';
import { Alert } from '@/components/ui/alert';
import { ButtonLink } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ResponsiveTable, type Column } from '@/components/ui/responsive-table';
import { Skeleton } from '@/components/ui/skeleton';
import { type LeaveRequestView } from '@/lib/types/domain';
import { formatDate, formatDateRange } from '@/lib/utils/dates';
import { formatNumber } from '@/lib/utils/format';

const columns: Column<LeaveRequestView>[] = [
  {
    key: 'type',
    header: 'Type',
    primary: true,
    // Opens the request (TASK-041); the name says which one — every row has a type.
    cell: (row) => (
      <Link
        href={`/requests/${row.id}`}
        aria-label={`${row.leaveType.name} request, ${formatDateRange(row.startDate, row.endDate)}`}
        className="inline-flex min-h-10 items-center rounded-sm hover:underline"
      >
        <LeaveTypeTag name={row.leaveType.name} className="font-medium text-primary" />
      </Link>
    ),
  },
  {
    key: 'dates',
    header: 'Dates',
    cell: (row) => formatDateRange(row.startDate, row.endDate),
  },
  {
    key: 'days',
    header: 'Days',
    align: 'right',
    cell: (row) => <span className="tabular-nums">{formatNumber(row.days)}</span>,
  },
  {
    key: 'status',
    header: 'Status',
    cell: (row) => <StatusBadge status={row.status} />,
  },
  {
    key: 'decision',
    header: 'Note',
    hideOnMobile: false,
    className: 'max-w-xs',
    cell: (row) =>
      row.cancelledAt ? (
        <span className="text-fg-muted">Cancelled on {formatDate(row.cancelledAt)}</span>
      ) : row.decisionReason ? (
        <span className="text-fg-muted">{row.decisionReason}</span>
      ) : row.decider ? (
        <span className="text-fg-muted">by {row.decider.name}</span>
      ) : (
        <span className="text-fg-muted">Awaiting manager</span>
      ),
  },
  {
    key: 'submitted',
    header: 'Submitted',
    hideOnMobile: true,
    cell: (row) => <span className="text-fg-muted">{formatDate(row.createdAt)}</span>,
  },
];

/** The employee's own pending requests can be cancelled (TASK-036) — on My requests only. */
const cancelColumn: Column<LeaveRequestView> = {
  key: 'action',
  header: 'Action',
  cell: (row) =>
    row.status === 'pending' ? (
      <CancelRequest
        requestId={row.id}
        summary={`${row.leaveType.name} · ${formatDateRange(row.startDate, row.endDate)}`}
      />
    ) : null,
};

interface RequestListProps {
  requests: LeaveRequestView[];
  isLoading?: boolean;
  error?: string | null;
  caption?: string;
  /** Override the empty state (e.g. for a filtered view). */
  empty?: ReactNode;
  /**
   * Offer "Cancel request" on pending rows. My requests only: the dashboard's recent requests stay
   * read-only, so its script budget doesn't grow (TASK-036).
   */
  canCancel?: boolean;
}

export function RequestList({
  requests,
  isLoading = false,
  error = null,
  caption = 'My leave requests',
  empty,
  canCancel = false,
}: RequestListProps) {
  if (error) {
    return (
      <div className="p-4 md:p-6">
        <Alert variant="error" title="Couldn’t load requests">
          {error}
        </Alert>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex flex-col gap-3 p-4 md:p-6" aria-busy="true">
        {Array.from({ length: 4 }, (_, index) => (
          <Skeleton key={index} className="h-10 w-full" />
        ))}
      </div>
    );
  }

  if (requests.length === 0) {
    return (
      empty ?? (
        <EmptyState
          icon={ListChecks}
          title="No leave requests yet"
          description="Requests you submit will show up here with their status."
          action={
            <ButtonLink href="/requests/new" leftIcon={<CalendarPlus aria-hidden />}>
              Request leave
            </ButtonLink>
          }
        />
      )
    );
  }

  return (
    <ResponsiveTable
      caption={caption}
      columns={canCancel ? [...columns, cancelColumn] : columns}
      rows={requests}
      getRowKey={(row) => row.id}
    />
  );
}
