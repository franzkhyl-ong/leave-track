import { afterEach, describe, expect, it, vi } from 'vitest';
import { postLeaveRequest } from '@/app/(app)/requests/new/submit-request';
import { LEAVE_TYPE_IDS } from '@/lib/mock/fixtures';

/** The client side of POST /api/leave-requests: envelope → form result. */

const input = {
  leaveTypeId: LEAVE_TYPE_IDS.vacation,
  startDate: '2026-12-01',
  endDate: '2026-12-02',
  startHalfDay: false,
  endHalfDay: false,
  reason: 'Trip',
};

function respondWith(status: number, body: unknown) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })));
}

const failure = (code: string, message: string) => ({ success: false, error: { code, message } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('postLeaveRequest', () => {
  it('posts JSON to the API and returns the approver and warning', async () => {
    respondWith(201, {
      success: true,
      data: { request: {}, approver: { kind: 'hr' }, warning: null },
    });
    expect(await postLeaveRequest(input)).toEqual({
      ok: true,
      approver: { kind: 'hr' },
      warning: null,
    });
    expect(fetch).toHaveBeenCalledWith(
      '/api/leave-requests',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      }),
    );
  });

  it('asks the user to sign in again only for a 401', async () => {
    respondWith(401, failure('UNAUTHORIZED', 'Authentication required'));
    expect(await postLeaveRequest(input)).toEqual({
      ok: false,
      error: 'Your session has ended. Sign in again, then resubmit.',
    });
  });

  it('shows the server’s message when the account isn’t set up (403), not “sign in again”', async () => {
    const message = 'Your account isn’t set up in LeaveTrack yet. Contact HR.';
    respondWith(403, failure('FORBIDDEN', message));
    expect(await postLeaveRequest(input)).toEqual({ ok: false, error: message });
  });

  it('passes validation and conflict messages through', async () => {
    respondWith(409, failure('CONFLICT', 'These dates overlap your request for 1 Dec 2026'));
    expect(await postLeaveRequest(input)).toEqual({
      ok: false,
      error: 'These dates overlap your request for 1 Dec 2026',
    });
  });

  it('reports a network failure or a non-JSON reply as a connection problem', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    expect((await postLeaveRequest(input)).ok).toBe(false);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>', { status: 502 })));
    expect(await postLeaveRequest(input)).toEqual({
      ok: false,
      error: expect.stringMatching(/couldn’t reach LeaveTrack/),
    });
  });
});
