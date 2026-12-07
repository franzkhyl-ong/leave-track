import { CircleSlash, Clock } from 'lucide-react';
import { LeaveTypeTag, leaveTypeTone, TONE_BORDER } from '@/components/leave/leave-type-tag';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { type LeaveBalanceSummary } from '@/lib/types/domain';
import { cn } from '@/lib/utils/cn';
import { formatDate } from '@/lib/utils/dates';
import { formatDays, formatNumber } from '@/lib/utils/format';

/** Confirmed and pending are shown separately — pending is never deducted (US-02 AC2). */
export function BalanceCard({ summary }: { summary: LeaveBalanceSummary }) {
  const { leaveType, confirmed, pending, asOf, nextExpiry } = summary;
  const tone = leaveTypeTone(leaveType.name);

  return (
    <Card className={cn('flex flex-col border-t-4 p-4 md:p-5', TONE_BORDER[tone])}>
      <h3 className="sr-only">{leaveType.name} balance</h3>
      <LeaveTypeTag name={leaveType.name} className="font-medium" />

      {confirmed === null ? (
        <>
          <p className="mt-3 flex items-center gap-2 text-2xl font-semibold text-fg">
            <CircleSlash aria-hidden className="size-5 text-fg-muted" />
            Not tracked
          </p>
          <p className="mt-2 text-sm text-fg-muted">
            {leaveType.name} leave has no balance, so requests are never blocked by a balance check.
          </p>
        </>
      ) : (
        <>
          <p className="mt-3 text-fg">
            <span className="text-3xl font-semibold tracking-tight tabular-nums">
              {formatNumber(confirmed)}
            </span>
            <span className="ml-1.5 text-sm text-fg-muted">
              {confirmed === 1 ? 'day' : 'days'} available
            </span>
          </p>
          {asOf ? (
            <p className="mt-1 text-xs text-fg-muted">As of {formatDate(asOf)} accrual</p>
          ) : null}
          {leaveType.credited ? (
            // Earned, not accrued (TASK-045): when the soonest credit runs out matters more.
            <p className="mt-1 text-xs text-fg-muted">
              {nextExpiry
                ? `Earned as credits · ${formatDays(nextExpiry.days)} must be used by ${formatDate(nextExpiry.expiresOn)}`
                : 'Earned as credits when you work extra'}
            </p>
          ) : null}
        </>
      )}

      <div className="mt-auto pt-4">
        <p
          className={cn(
            'flex items-center gap-1.5 border-t border-border pt-3 text-sm',
            pending > 0 ? 'text-pending' : 'text-fg-muted',
          )}
        >
          <Clock aria-hidden className="size-4 shrink-0" />
          {pending > 0 ? `${formatDays(pending)} pending approval` : 'Nothing pending'}
        </p>
      </div>
    </Card>
  );
}

export function BalanceCardSkeleton() {
  return (
    <Card className="flex flex-col gap-3 border-t-4 border-t-border p-4 md:p-5">
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-9 w-32" />
      <Skeleton className="h-3 w-28" />
      <Skeleton className="mt-4 h-4 w-36" />
    </Card>
  );
}
