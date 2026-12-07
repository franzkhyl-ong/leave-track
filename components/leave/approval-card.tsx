'use client';

import { CalendarClock, Check, Hourglass, Users, UserX, X } from 'lucide-react';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { LeaveTypeTag } from '@/components/leave/leave-type-tag';
import { StatusBadge } from '@/components/leave/status-badge';
import { Alert } from '@/components/ui/alert';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/form-controls';
import { FormField } from '@/components/ui/form-field';
import { type LeaveRequestView, type TeamRequestView } from '@/lib/types/domain';
import { formatDate, formatDateRange } from '@/lib/utils/dates';
import { formatDays } from '@/lib/utils/format';

export type DecisionResult = { ok: true } | { ok: false; error: string };

/** A pending request has waited long enough to flag (TASK-042). */
export const WAITING_FLAG_DAYS = 3;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * What makes a pending request urgent (TASK-042), from the server's Philippine day counts —
 * never the browser's clock. Nothing when neither applies.
 */
export function urgencyLabels({
  waitingDays,
  startsInDays,
}: {
  waitingDays?: number;
  startsInDays?: number;
}): { waiting: string | null; starts: string | null } {
  const waiting =
    waitingDays !== undefined && waitingDays >= WAITING_FLAG_DAYS
      ? `Waiting ${plural(waitingDays, 'day')}`
      : null;
  const starts =
    startsInDays === undefined || startsInDays > 1
      ? null
      : startsInDays === 1
        ? 'Starts tomorrow'
        : startsInDays === 0
          ? 'Starts today'
          : `Started ${plural(-startsInDays, 'day')} ago`;
  return { waiting, starts };
}

export interface ApprovalCardProps {
  /** `balance`: the requester's balance for this leave type (TeamRequestView); `null` = untracked. */
  request: LeaveRequestView & { balance?: number | null } & Partial<
      Pick<TeamRequestView, 'overlaps' | 'waitingDays' | 'startsInDays'>
    >;
  /**
   * POST /api/leave-requests/:id/decision (TASK-014), wired by the /approvals container.
   * Without both handlers the card is read-only (no Approve / Reject buttons).
   */
  onApprove?: (requestId: string) => Promise<DecisionResult>;
  onReject?: (requestId: string, reason: string) => Promise<DecisionResult>;
}

type CardStatus =
  | { kind: 'idle' }
  | { kind: 'approving' }
  | { kind: 'rejecting' }
  | { kind: 'error'; message: string };

export function ApprovalCard({ request, onApprove, onReject }: ApprovalCardProps) {
  const [status, setStatus] = useState<CardStatus>({ kind: 'idle' });
  const [rejectOpen, setRejectOpen] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState<string>();
  const isPending = request.status === 'pending';
  const urgency = isPending ? urgencyLabels(request) : { waiting: null, starts: null };
  const overlaps = isPending ? (request.overlaps ?? []) : [];
  const canDecide = isPending && Boolean(onApprove && onReject);
  const busy = status.kind === 'approving' || status.kind === 'rejecting';
  // Over-balance approvals are allowed (the balance goes negative); show the shortfall first.
  const shortfall =
    isPending && request.balance != null && request.days > request.balance
      ? request.days - request.balance
      : null;

  async function approve() {
    if (!onApprove) return;
    setStatus({ kind: 'approving' });
    const result = await onApprove(request.id);
    setStatus(result.ok ? { kind: 'idle' } : { kind: 'error', message: result.error });
  }

  async function reject() {
    const reason = rejectReason.trim();
    if (!reason) return setRejectError('Add a reason so the employee knows why');
    setRejectOpen(false);
    if (!onReject) return;
    setStatus({ kind: 'rejecting' });
    const result = await onReject(request.id, reason);
    setStatus(result.ok ? { kind: 'idle' } : { kind: 'error', message: result.error });
  }

  const titleId = `request-${request.id}-title`;

  return (
    <Card className="p-4 md:p-5">
      <article aria-labelledby={titleId}>
        <div className="flex items-start gap-3">
          <Avatar name={request.requester.name} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <h3 id={titleId} className="font-semibold text-fg">
                {request.requester.name}
              </h3>
              <span className="flex flex-wrap items-center gap-1.5">
                {request.requester.left ? (
                  <Badge>
                    <UserX aria-hidden />
                    Left
                  </Badge>
                ) : null}
                <StatusBadge status={request.status} />
                {urgency.waiting ? (
                  <Badge variant="warning">
                    <Hourglass aria-hidden />
                    {urgency.waiting}
                  </Badge>
                ) : null}
                {urgency.starts ? (
                  <Badge variant="warning">
                    <CalendarClock aria-hidden />
                    {urgency.starts}
                  </Badge>
                ) : null}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <LeaveTypeTag name={request.leaveType.name} />
              <span className="text-fg">{formatDateRange(request.startDate, request.endDate)}</span>
              <span className="text-fg-muted tabular-nums">{formatDays(request.days)}</span>
            </div>
          </div>
        </div>

        <p className="mt-3 rounded-md bg-surface-muted px-3 py-2 text-sm text-fg">
          <span className="sr-only">Reason: </span>“{request.reason}”
        </p>

        {overlaps.length > 0 ? (
          // Coverage (TASK-042): who else on the team is off on these dates, in words.
          <div className="mt-3 flex items-start gap-2 rounded-md border border-border px-3 py-2 text-sm text-fg">
            <Users aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" />
            <p className="min-w-0">
              <span className="font-medium">Also off:</span>{' '}
              {overlaps.map((other, index) => (
                <span key={`${other.userId}-${other.startDate}`}>
                  {index > 0 ? '; ' : null}
                  {other.isYou ? 'You' : other.name} ·{' '}
                  {formatDateRange(other.startDate, other.endDate)} ({other.status})
                </span>
              ))}
            </p>
          </div>
        ) : null}

        {!isPending && request.decider && request.decidedAt ? (
          <p className="mt-3 text-sm text-fg-muted">
            {request.status === 'approved' ? 'Approved' : 'Rejected'} by {request.decider.name} on{' '}
            {formatDate(request.decidedAt)}
            {request.decisionReason ? ` — “${request.decisionReason}”` : null}
          </p>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3">
          <p className="text-xs text-fg-muted">Submitted {formatDate(request.createdAt)}</p>
          {/* The request's own page, with its history (TASK-041). */}
          <Link
            href={`/requests/${request.id}`}
            aria-label={`Details of ${request.requester.name}’s request, ${formatDateRange(request.startDate, request.endDate)}`}
            className="inline-flex min-h-10 items-center text-sm font-medium text-primary hover:underline"
          >
            Details
          </Link>
        </div>

        {shortfall !== null && request.balance != null ? (
          <Alert variant="warning" className="mt-4">
            Approving leaves {request.requester.name} {formatDays(shortfall)} short (balance{' '}
            {formatDays(request.balance)}, request {formatDays(request.days)}). The balance will go
            negative.
          </Alert>
        ) : null}

        {status.kind === 'error' ? (
          <Alert variant="error" className="mt-4">
            {status.message}
          </Alert>
        ) : null}
        {canDecide ? (
          <div className="mt-4 grid grid-cols-2 gap-2 sm:flex sm:justify-end">
            <Button
              variant="secondary"
              leftIcon={<X aria-hidden />}
              disabled={busy}
              isLoading={status.kind === 'rejecting'}
              onClick={() => {
                setRejectError(undefined);
                setRejectOpen(true);
              }}
            >
              Reject
            </Button>
            <Button
              leftIcon={<Check aria-hidden />}
              disabled={busy}
              isLoading={status.kind === 'approving'}
              onClick={approve}
            >
              Approve
            </Button>
          </div>
        ) : null}
      </article>

      <Dialog
        open={rejectOpen}
        onClose={() => setRejectOpen(false)}
        // The reason is required, so keyboard users start there (#32).
        initialFocusRef={reasonRef}
        title={`Reject ${request.requester.name}’s request?`}
        description={`${request.leaveType.name} · ${formatDateRange(request.startDate, request.endDate)}. No balance will change.`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRejectOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={reject}>
              Reject request
            </Button>
          </>
        }
      >
        <FormField
          id={`reject-reason-${request.id}`}
          label="Reason for rejection"
          required
          hint="Shared with the employee and recorded in the audit log."
          error={rejectError}
        >
          {(control) => (
            <Textarea
              {...control}
              ref={reasonRef}
              rows={3}
              maxLength={500}
              value={rejectReason}
              onChange={(event) => {
                setRejectReason(event.target.value);
                if (rejectError) setRejectError(undefined);
              }}
            />
          )}
        </FormField>
      </Dialog>
    </Card>
  );
}
