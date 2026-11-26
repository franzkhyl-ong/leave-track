'use client';

import { useRouter } from 'next/navigation';
import { LeaveRequestForm, type SubmitResult } from '@/components/leave/leave-request-form';
import type { ApiResponse } from '@/lib/api/response';
import {
  type LeaveBalanceSummary,
  type LeaveType,
  type SubmitLeaveRequestResult,
} from '@/lib/types/domain';
import { type LeaveRequestInput } from '@/lib/validation/leave-request';

const NETWORK_ERROR = 'We couldn’t reach LeaveTrack. Check your connection and try again.';

/** Sends the form to POST /api/leave-requests and maps the envelope to form state. */
export async function postLeaveRequest(input: LeaveRequestInput): Promise<SubmitResult> {
  let body: ApiResponse<SubmitLeaveRequestResult>;
  try {
    const response = await fetch('/api/leave-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    body = (await response.json()) as ApiResponse<SubmitLeaveRequestResult>;
  } catch {
    return { ok: false, error: NETWORK_ERROR };
  }
  if (body.success) {
    return { ok: true, approver: body.data.approver, warning: body.data.warning };
  }
  // Only a real 401 (no session) is fixed by signing in again; anything else — e.g. 403
  // "account isn't set up" — carries a message the user needs to see as-is.
  if (body.error.code === 'UNAUTHORIZED') {
    return { ok: false, error: 'Your session has ended. Sign in again, then resubmit.' };
  }
  return { ok: false, error: body.error.message };
}

interface SubmitRequestProps {
  leaveTypes: LeaveType[];
  balances: LeaveBalanceSummary[];
}

/** Route-level container: the form stays presentational and receives its submit handler. */
export function SubmitRequest({ leaveTypes, balances }: SubmitRequestProps) {
  const router = useRouter();

  async function submit(input: LeaveRequestInput): Promise<SubmitResult> {
    const result = await postLeaveRequest(input);
    // Re-render the server components so "Available to request" includes the new pending days.
    // Client state (the form's success message) survives a refresh.
    if (result.ok) router.refresh();
    return result;
  }

  return <LeaveRequestForm leaveTypes={leaveTypes} balances={balances} onSubmit={submit} />;
}
