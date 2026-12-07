'use client';

import { Ban } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useAnnounceCancel } from '@/components/leave/cancel-announcer';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import type { ApiResponse } from '@/lib/api/response';
import { type CancelOutcome } from '@/lib/types/domain';

const NETWORK_ERROR = 'We couldn’t reach LeaveTrack. Check your connection and try again.';
const UNREADABLE_RESPONSE = 'Something went wrong. Please try again.';

export type CancelResponse = { ok: true; outcome: CancelOutcome } | { ok: false; error: string };

/** Sends POST /api/leave-requests/:id/cancel (TASK-036) and maps the envelope. */
export async function postCancel(requestId: string): Promise<CancelResponse> {
  let response: Response;
  try {
    response = await fetch(`/api/leave-requests/${encodeURIComponent(requestId)}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
  let body: ApiResponse<CancelOutcome>;
  try {
    body = (await response.json()) as ApiResponse<CancelOutcome>;
  } catch {
    // The server answered, but not with our envelope (e.g. a proxy's 502 HTML page).
    return { ok: false, error: UNREADABLE_RESPONSE };
  }
  if (body.success) return { ok: true, outcome: body.data };
  if (body.error.code === 'UNAUTHORIZED') {
    return { ok: false, error: 'Your session has ended. Sign in again, then try again.' };
  }
  return { ok: false, error: body.error.message };
}

interface CancelRequestProps {
  requestId: string;
  /** "Vacation · 21 Dec – 24 Dec 2026": what the employee is about to cancel. */
  summary: string;
}

/**
 * "Cancel request" on one of the employee's own pending requests (TASK-036), with a confirmation
 * dialog. On success the page refreshes: the row shows "Cancelled" and the button goes away. The
 * request is kept — in My requests and the audit report — never deleted.
 */
export function CancelRequest({ requestId, summary }: CancelRequestProps) {
  const router = useRouter();
  const announce = useAnnounceCancel();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    const result = await postCancel(requestId);
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setOpen(false);
    // The button goes away with the refresh: say what happened, and keep the user's place (#66).
    announce?.(`Request cancelled: ${summary}. It stays in your requests, under All.`);
    router.refresh();
  }

  return (
    <>
      <Button
        variant="secondary"
        leftIcon={<Ban aria-hidden />}
        aria-label={`Cancel request: ${summary}`}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        Cancel request
      </Button>
      <Dialog
        open={open}
        onClose={() => {
          if (!busy) setOpen(false);
        }}
        title="Cancel this request?"
        description={`${summary}. It stays in your history and the audit log, and your manager no longer needs to decide it.`}
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => setOpen(false)}>
              Keep it
            </Button>
            <Button variant="danger" isLoading={busy} onClick={confirm}>
              Cancel request
            </Button>
          </>
        }
      >
        {error ? <Alert variant="error">{error}</Alert> : null}
      </Dialog>
    </>
  );
}
