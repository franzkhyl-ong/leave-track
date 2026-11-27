'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { type DecisionResult } from '@/components/leave/approval-card';
import { ApprovalQueue } from '@/components/leave/approval-queue';
import { Alert } from '@/components/ui/alert';
import type { ApiResponse } from '@/lib/api/response';
import { type DecisionOutcome, type TeamRequestView } from '@/lib/types/domain';
import { formatDays } from '@/lib/utils/format';
import { type DecisionPayload } from '@/lib/validation/decision';

const NETWORK_ERROR = 'We couldn’t reach LeaveTrack. Check your connection and try again.';
const UNREADABLE_RESPONSE = 'Something went wrong. Please try again.';

export type DecisionResponse =
  { ok: true; outcome: DecisionOutcome } | { ok: false; code?: string; error: string };

/** Sends a decision to POST /api/leave-requests/:id/decision and maps the envelope. */
export async function postDecision(
  requestId: string,
  payload: DecisionPayload,
): Promise<DecisionResponse> {
  let response: Response;
  try {
    response = await fetch(`/api/leave-requests/${encodeURIComponent(requestId)}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
  let body: ApiResponse<DecisionOutcome>;
  try {
    body = (await response.json()) as ApiResponse<DecisionOutcome>;
  } catch {
    // The server answered, but not with our envelope (e.g. a proxy's 502 HTML page).
    return { ok: false, error: UNREADABLE_RESPONSE };
  }
  if (body.success) return { ok: true, outcome: body.data };
  if (body.error.code === 'UNAUTHORIZED') {
    return {
      ok: false,
      code: body.error.code,
      error: 'Your session has ended. Sign in again, then try again.',
    };
  }
  return { ok: false, code: body.error.code, error: body.error.message };
}

function successMessage(request: TeamRequestView | undefined, outcome: DecisionOutcome): string {
  // The list may have been refreshed while the decision was in flight.
  if (!request) return outcome.status === 'approved' ? 'Request approved.' : 'Request rejected.';
  const whose = `${request.requester.name}’s ${request.leaveType.name} request`;
  if (outcome.status === 'rejected') return `Rejected ${whose}. Their balance hasn’t changed.`;
  return outcome.balance === null
    ? `Approved ${whose}.`
    : `Approved ${whose}. Their ${request.leaveType.name} balance is now ${formatDays(outcome.balance)}.`;
}

interface ApprovalDecisionsProps {
  requests: TeamRequestView[];
  variant: 'pending' | 'decided';
  error?: string | null;
  emptyPendingDescription?: string;
}

/**
 * Route-level container for /approvals: wires the cards' Approve / Reject to the API and
 * refreshes the server components so the queue, tab counts and nav badge stay current.
 * The decided tab stays read-only (no handlers → no buttons).
 */
export function ApprovalDecisions({ requests, variant, ...queueProps }: ApprovalDecisionsProps) {
  const router = useRouter();
  const [notice, setNotice] = useState<{ variant: 'success' | 'info'; text: string } | null>(null);
  const noticeRef = useRef<HTMLDivElement>(null);

  // The decided card leaves the queue, taking keyboard focus with it. Move focus to the notice so
  // the next Tab lands on the next request instead of the top of the page.
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  async function decide(requestId: string, payload: DecisionPayload): Promise<DecisionResult> {
    setNotice(null);
    const request = requests.find((item) => item.id === requestId);
    const result = await postDecision(requestId, payload);
    if (result.ok) {
      setNotice({ variant: 'success', text: successMessage(request, result.outcome) });
      // The card leaves the pending list; the notice above keeps the outcome on screen.
      router.refresh();
      return { ok: true };
    }
    if (result.code === 'CONFLICT') {
      // Someone else decided it first: show why, and reload the queue without it.
      setNotice({ variant: 'info', text: `${result.error}. The queue has been refreshed.` });
      router.refresh();
    }
    return { ok: false, error: result.error };
  }

  const pending = variant === 'pending';
  return (
    <>
      {/* The one live region for decision outcomes: it stays mounted, so its changes are announced. */}
      <div ref={noticeRef} tabIndex={-1} aria-live="polite" aria-atomic="true">
        {notice ? (
          <Alert variant={notice.variant} live={false} className="mb-4">
            {notice.text}
          </Alert>
        ) : null}
      </div>
      <ApprovalQueue
        {...queueProps}
        variant={variant}
        requests={requests}
        onApprove={pending ? (id) => decide(id, { decision: 'approve' }) : undefined}
        onReject={pending ? (id, reason) => decide(id, { decision: 'reject', reason }) : undefined}
      />
    </>
  );
}
