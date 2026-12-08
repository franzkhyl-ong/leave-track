import type { ApiResponse } from '@/lib/api/response';

/**
 * POSTs JSON to a CTO route (TASK-047) and maps the envelope — the claim, decision and cancel
 * actions share it. A lost response may still have been saved, so the message says to check.
 */
export type CtoPostResult<T> = { ok: true; data: T } | { ok: false; error: string };

export async function postCto<T>(url: string, body: unknown): Promise<CtoPostResult<T>> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    return {
      ok: false,
      error: 'We couldn’t reach LeaveTrack. Refresh the page to see whether it was saved.',
    };
  }
  let envelope: ApiResponse<T>;
  try {
    envelope = (await response.json()) as ApiResponse<T>;
  } catch {
    return { ok: false, error: 'Something went wrong. Please try again.' };
  }
  if (envelope.success) return { ok: true, data: envelope.data };
  if (envelope.error.code === 'UNAUTHORIZED') {
    return { ok: false, error: 'Your session has ended. Sign in again, then try again.' };
  }
  return { ok: false, error: envelope.error.message };
}
