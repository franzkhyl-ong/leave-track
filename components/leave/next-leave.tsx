import { CalendarCheck, Palmtree } from 'lucide-react';
import Link from 'next/link';
import { Alert } from '@/components/ui/alert';
import { Card } from '@/components/ui/card';
import { type NextLeave as Next } from '@/lib/types/domain';
import { addDays, formatDate, formatDateRange } from '@/lib/utils/dates';

/**
 * Your next approved leave on your home page (TASK-044): a countdown in Philippine days, worked
 * out by the server. Data arrives via props; the page loads it.
 */

/** "in 14 days", "tomorrow", or — once it has started — "back on Thu 25 Dec". */
export function countdown({ startsInDays, request }: Next): string {
  if (startsInDays > 1) return `in ${startsInDays} days`;
  if (startsInDays === 1) return 'tomorrow';
  return `back on ${formatDate(addDays(request.endDate, 1))}`;
}

export function NextLeave({ next, error = null }: { next: Next | null; error?: string | null }) {
  if (error) {
    return (
      <Alert variant="error" title="Couldn’t load your next leave">
        {error}
      </Alert>
    );
  }
  if (!next) {
    return (
      <Card className="flex flex-wrap items-center gap-3 p-4 md:p-5">
        <CalendarCheck aria-hidden className="size-5 shrink-0 text-fg-muted" />
        <p className="min-w-0 flex-1 text-sm text-fg-muted">No approved leave coming up.</p>
        <Link
          href="/requests/new"
          className="inline-flex min-h-10 items-center text-sm font-medium text-primary hover:underline"
        >
          Request leave
        </Link>
      </Card>
    );
  }
  const onLeave = next.startsInDays <= 0;
  const { request } = next;
  return (
    <Card className="p-4 md:p-5">
      {/* The whole card opens the request (TASK-041). */}
      <Link href={`/requests/${request.id}`} className="flex items-center gap-4 rounded-md">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-approved-subtle text-approved">
          <Palmtree aria-hidden className="size-6" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm text-fg-muted">
            {onLeave ? 'You’re on leave today' : 'Your next leave'}
          </span>
          <span className="block text-lg font-semibold text-fg">
            {request.leaveType.name} · {formatDateRange(request.startDate, request.endDate)}
          </span>
          <span className="block text-sm font-medium text-approved">{countdown(next)}</span>
        </span>
      </Link>
    </Card>
  );
}
