import { Ban, Check, Gift } from 'lucide-react';
import { Alert } from '@/components/ui/alert';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { EmptyState } from '@/components/ui/empty-state';
import { ResponsiveTable, type Column } from '@/components/ui/responsive-table';
import { Skeleton } from '@/components/ui/skeleton';
import { type CtoCredit } from '@/lib/types/domain';
import { formatDate } from '@/lib/utils/dates';
import { formatDays } from '@/lib/utils/format';

/**
 * Your CTO credits (TASK-045): each one, how much is left, and the last day it can be used —
 * soonest to expire first. Status is a badge with an icon and words, never colour alone. Data
 * arrives via props; the balance page loads it for the signed-in user.
 */

const STATUS: Record<
  CtoCredit['status'],
  { label: string; variant: BadgeProps['variant']; icon: typeof Check }
> = {
  active: { label: 'Usable', variant: 'success', icon: Check },
  used: { label: 'Used', variant: 'neutral', icon: Check },
  expired: { label: 'Expired', variant: 'neutral', icon: Ban },
};

const columns: Column<CtoCredit>[] = [
  {
    key: 'worked',
    header: 'Worked on',
    primary: true,
    cell: (credit) => <span className="font-medium">{formatDate(credit.workedOn)}</span>,
  },
  {
    key: 'days',
    header: 'Earned',
    align: 'right',
    cell: (credit) => <span className="tabular-nums">{formatDays(credit.days)}</span>,
  },
  {
    key: 'left',
    header: 'Left',
    align: 'right',
    // An expired credit has nothing left to use, whatever went unused (code review).
    cell: (credit) =>
      credit.status === 'expired' ? (
        <span className="text-fg-muted">
          <span aria-hidden>—</span>
          <span className="sr-only">None, expired</span>
        </span>
      ) : (
        <span className="tabular-nums">{formatDays(credit.remaining)}</span>
      ),
  },
  { key: 'expires', header: 'Use by', cell: (credit) => formatDate(credit.expiresOn) },
  {
    key: 'status',
    header: 'Status',
    cell: (credit) => {
      const { label, variant, icon: Icon } = STATUS[credit.status];
      return (
        <Badge variant={variant}>
          <Icon aria-hidden />
          {label}
        </Badge>
      );
    },
  },
  {
    key: 'reason',
    header: 'Reason',
    className: 'max-w-xs',
    cell: (credit) => <span className="text-fg-muted">{credit.reason}</span>,
  },
  {
    key: 'granted',
    header: 'Credited by',
    hideOnMobile: true,
    cell: (credit) => <span className="text-fg-muted">{credit.grantedBy.name}</span>,
  },
];

interface CtoCreditsProps {
  credits: CtoCredit[];
  isLoading?: boolean;
  error?: string | null;
}

export function CtoCredits({ credits, isLoading = false, error = null }: CtoCreditsProps) {
  if (error) {
    return (
      <Alert variant="error" title="Couldn’t load your CTO credits">
        {error}
      </Alert>
    );
  }
  if (isLoading) {
    return (
      <div role="status" aria-busy="true" className="flex flex-col gap-2">
        <span className="sr-only">Loading your CTO credits…</span>
        {Array.from({ length: 2 }, (_, index) => (
          <Skeleton key={index} className="h-12 w-full" />
        ))}
      </div>
    );
  }
  if (credits.length === 0) {
    return (
      <EmptyState
        icon={Gift}
        title="No CTO credits yet"
        description="When you work extra — overtime, a rest day or a holiday — your manager credits it here. Each credit can be used for 3 months."
      />
    );
  }
  return (
    <ResponsiveTable
      caption="Your CTO credits, soonest to expire first"
      columns={columns}
      rows={credits}
      getRowKey={(credit) => credit.id}
    />
  );
}
