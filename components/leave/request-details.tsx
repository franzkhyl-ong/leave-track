import {
  ArrowRight,
  Ban,
  CalendarPlus,
  Check,
  Send,
  UserX,
  X,
  type LucideIcon,
} from 'lucide-react';
import { CancelRequest } from '@/components/leave/cancel-request';
import { StatusBadge } from '@/components/leave/status-badge';
import { Badge } from '@/components/ui/badge';
import { ButtonLink, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  AUDIT_ACTION_LABELS,
  ROLE_LABELS,
  type AuditAction,
  type LeaveRequestView,
  type RequestDetails as Details,
} from '@/lib/types/domain';
import { formatDateRange, formatDateTime } from '@/lib/utils/dates';
import { cn } from '@/lib/utils/cn';
import { formatDays } from '@/lib/utils/format';

/**
 * One request on its own page (TASK-041): the facts, the decision or cancellation, its history from
 * the audit log in Philippine time, and the one thing the viewer may do — cancel their own pending
 * request (TASK-036) or review it in Approvals. Data arrives via props, scoped in SQL by the page.
 */

/** Each history step's icon and colour pair (verified token pairs; words carry the meaning). */
const STEP: Record<AuditAction, { icon: LucideIcon; tone: string }> = {
  submitted: { icon: Send, tone: 'bg-primary-subtle text-primary' },
  approved: { icon: Check, tone: 'bg-approved-subtle text-approved' },
  rejected: { icon: X, tone: 'bg-rejected-subtle text-rejected' },
  cancelled: { icon: Ban, tone: 'bg-surface-muted text-fg-muted' },
};

interface RequestDetailsProps {
  details: Details;
  /** The signed-in user: their own request and actions say "you". */
  viewerId: string;
}

/** "Vacation · 21 Dec – 24 Dec 2026": what a cancel dialog and link names call the request. */
export function requestSummary(request: LeaveRequestView): string {
  return `${request.leaveType.name} · ${formatDateRange(request.startDate, request.endDate)}`;
}

function halfDays(request: LeaveRequestView): string | null {
  const parts = [
    request.startHalfDay ? 'starts at midday' : null,
    request.endHalfDay ? 'ends at midday' : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : null;
}

function Outcome({ request, own }: { request: LeaveRequestView; own: boolean }) {
  if (request.status === 'cancelled' && request.cancelledAt) {
    return (
      <>
        Cancelled by {own ? 'you' : request.requester.name} on {formatDateTime(request.cancelledAt)}
      </>
    );
  }
  if (request.decider && request.decidedAt) {
    return (
      <>
        {request.status === 'approved' ? 'Approved' : 'Rejected'} by {request.decider.name} on{' '}
        {formatDateTime(request.decidedAt)}
        {request.decisionReason ? <> — “{request.decisionReason}”</> : null}
      </>
    );
  }
  return <>Awaiting a decision</>;
}

export function RequestDetails({ details, viewerId }: RequestDetailsProps) {
  const { request, history, canCancel, canReview } = details;
  const approved = request.status === 'approved';
  const own = request.requester.id === viewerId;
  const half = halfDays(request);
  return (
    <div className="flex flex-col gap-6">
      <Card className="p-4 md:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={request.status} />
          {request.requester.left ? (
            <Badge>
              <UserX aria-hidden />
              Left
            </Badge>
          ) : null}
        </div>
        <dl className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
          {own ? null : (
            <div>
              <dt className="text-sm text-fg-muted">Requested by</dt>
              <dd className="font-medium text-fg">{request.requester.name}</dd>
            </div>
          )}
          <div>
            <dt className="text-sm text-fg-muted">Dates</dt>
            <dd className="text-fg">
              {formatDateRange(request.startDate, request.endDate)}
              {half ? <span className="block text-sm text-fg-muted">{half}</span> : null}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-fg-muted">Days</dt>
            <dd className="text-fg tabular-nums">{formatDays(request.days)}</dd>
          </div>
          <div>
            <dt className="text-sm text-fg-muted">Submitted</dt>
            <dd className="text-fg">{formatDateTime(request.createdAt)}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-sm text-fg-muted">Reason</dt>
            <dd className="break-words text-fg">“{request.reason}”</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-sm text-fg-muted">Decision</dt>
            <dd className="break-words text-fg">
              <Outcome request={request} own={own} />
            </dd>
          </div>
        </dl>
        {canCancel || canReview || approved ? (
          <div className="mt-6 flex flex-wrap gap-2 border-t border-border pt-4">
            {approved ? (
              // A plain download link, not next/link: nothing should prefetch the file (TASK-044).
              <a
                href={`/api/leave-requests/${request.id}/calendar`}
                download
                // The name starts with the visible words, for voice control (WCAG 2.5.3).
                aria-label={`Add to calendar: ${request.leaveType.name} leave, ${formatDateRange(request.startDate, request.endDate)}`}
                className={buttonVariants({ variant: 'secondary' })}
              >
                <CalendarPlus aria-hidden />
                Add to calendar
              </a>
            ) : null}
            {canCancel ? (
              <CancelRequest requestId={request.id} summary={requestSummary(request)} />
            ) : null}
            {canReview ? (
              // Decisions stay in one place: the queue, with its balance check and locked scope.
              <ButtonLink href="/approvals">
                Review in Approvals
                <ArrowRight aria-hidden />
              </ButtonLink>
            ) : null}
          </div>
        ) : null}
      </Card>

      <section aria-labelledby="request-history">
        <h2 id="request-history" className="mb-3 text-lg font-semibold text-fg">
          History
        </h2>
        {history.length === 0 ? (
          <p className="text-sm text-fg-muted">No history recorded for this request.</p>
        ) : (
          // A timeline (TASK-043): oldest first, one step per audit row. The rule and the round
          // icons are decoration; each step says its action in words.
          <ol className="rounded-lg border border-border bg-surface px-4 py-2">
            {history.map((entry, index) => {
              const { icon: Icon, tone } = STEP[entry.action];
              const last = index === history.length - 1;
              return (
                <li key={entry.id} className="relative flex gap-3 py-3 text-sm">
                  {last ? null : (
                    <span
                      aria-hidden
                      className="absolute top-11 bottom-0 left-4 w-px -translate-x-1/2 bg-border"
                    />
                  )}
                  <span
                    aria-hidden
                    className={cn(
                      'relative flex size-8 shrink-0 items-center justify-center rounded-full',
                      tone,
                    )}
                  >
                    <Icon className="size-4" />
                  </span>
                  <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5 pt-1.5">
                    <p className="text-fg">
                      <span className="font-medium">{AUDIT_ACTION_LABELS[entry.action]}</span> by{' '}
                      {entry.actor.id === viewerId ? 'you' : entry.actor.name}{' '}
                      <span className="text-fg-muted">({ROLE_LABELS[entry.actor.role]})</span>
                    </p>
                    <time
                      dateTime={entry.occurredAt}
                      className="text-fg-muted tabular-nums sm:ml-auto"
                    >
                      {formatDateTime(entry.occurredAt)}
                    </time>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
