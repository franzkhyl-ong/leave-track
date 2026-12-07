import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApprovalDecisions, postDecision } from '@/app/(app)/approvals/approval-decisions';
import { ApprovalCard } from '@/components/leave/approval-card';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type TeamRequestView } from '@/lib/types/domain';

/** The client side of POST /api/leave-requests/:id/decision (TASK-014) and the approval card. */

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const REQUEST_ID = '00000000-0000-4000-8000-000000000401';

const request = (fields: Partial<TeamRequestView> = {}): TeamRequestView => ({
  id: REQUEST_ID,
  userId: USER_IDS.maya,
  leaveTypeId: LEAVE_TYPE_IDS.vacation,
  startDate: '2026-12-21',
  endDate: '2026-12-24',
  startHalfDay: false,
  endHalfDay: false,
  reason: 'Family holiday',
  status: 'pending',
  decidedBy: null,
  decidedAt: null,
  decisionReason: null,
  cancelledAt: null,
  isDeleted: false,
  createdAt: '2026-11-18T09:12:00Z',
  requester: { id: USER_IDS.maya, name: 'Maya Patel', email: 'maya@example.com' },
  leaveType: { id: LEAVE_TYPE_IDS.vacation, name: 'Vacation', tracksBalance: true },
  days: 4,
  decider: null,
  balance: 6,
  overlaps: [],
  waitingDays: 0,
  startsInDays: 30,
  ...fields,
});

function respondWith(status: number, body: unknown) {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status })));
}

const failure = (code: string, message: string) => ({ success: false, error: { code, message } });
const success = (status: 'approved' | 'rejected', balance: number | null) => ({
  success: true,
  data: { requestId: REQUEST_ID, status, balance },
});

// jsdom has no modal dialogs; the reject dialog only needs open/close to toggle `open`.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});

beforeEach(() => {
  refresh.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('postDecision', () => {
  it('posts JSON to the request’s decision endpoint and returns the outcome', async () => {
    respondWith(200, success('approved', 2));
    expect(await postDecision(REQUEST_ID, { decision: 'approve' })).toEqual({
      ok: true,
      outcome: { requestId: REQUEST_ID, status: 'approved', balance: 2 },
    });
    expect(fetch).toHaveBeenCalledWith(
      `/api/leave-requests/${REQUEST_ID}/decision`,
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: 'approve' }),
      }),
    );
  });

  it('asks the user to sign in again only for a 401', async () => {
    respondWith(401, failure('UNAUTHORIZED', 'Authentication required'));
    expect(await postDecision(REQUEST_ID, { decision: 'approve' })).toEqual({
      ok: false,
      code: 'UNAUTHORIZED',
      error: 'Your session has ended. Sign in again, then try again.',
    });
  });

  it('passes other errors through with their code', async () => {
    respondWith(403, failure('FORBIDDEN', 'You can’t decide this request'));
    expect(await postDecision(REQUEST_ID, { decision: 'approve' })).toEqual({
      ok: false,
      code: 'FORBIDDEN',
      error: 'You can’t decide this request',
    });
  });

  it('reports a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const result = await postDecision(REQUEST_ID, { decision: 'approve' });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/couldn’t reach/) });
  });

  it('doesn’t blame the connection when the server answers with something other than JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 502 })),
    );
    expect(await postDecision(REQUEST_ID, { decision: 'approve' })).toEqual({
      ok: false,
      error: 'Something went wrong. Please try again.',
    });
  });
});

describe('ApprovalDecisions', () => {
  it('approves, announces the new balance, and refreshes the queue', async () => {
    respondWith(200, success('approved', 2));
    const user = userEvent.setup();
    render(<ApprovalDecisions requests={[request()]} variant="pending" />);

    await user.click(screen.getByRole('button', { name: 'Approve' }));

    expect(
      await screen.findByText(
        'Approved Maya Patel’s Vacation request. Their Vacation balance is now 2 days.',
      ),
    ).toBeInTheDocument();
    expect(refresh).toHaveBeenCalledTimes(1);
    // The card is about to leave the queue: focus moves to the notice, not the page top.
    const region = screen.getByText(/^Approved Maya Patel/).closest('[aria-live]');
    expect(region).toHaveFocus();
    // One announcement: the live region, not a second status role inside it.
    expect(within(region as HTMLElement).queryByRole('status')).not.toBeInTheDocument();
  });

  it('still confirms a decision when the list changed while it was in flight', async () => {
    let resolve!: (response: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockReturnValue(new Promise<Response>((done) => (resolve = done))),
    );
    const user = userEvent.setup();
    const { rerender } = render(<ApprovalDecisions requests={[request()]} variant="pending" />);

    await user.click(screen.getByRole('button', { name: 'Approve' }));
    rerender(<ApprovalDecisions requests={[]} variant="pending" />);
    resolve(new Response(JSON.stringify(success('approved', 2)), { status: 200 }));

    // The handler keeps the list from the click, so the confirmation still names the request.
    expect(
      await screen.findByText(
        'Approved Maya Patel’s Vacation request. Their Vacation balance is now 2 days.',
      ),
    ).toBeInTheDocument();
  });

  it('rejects with the reason from the dialog', async () => {
    respondWith(200, success('rejected', 6));
    const user = userEvent.setup();
    render(<ApprovalDecisions requests={[request()]} variant="pending" />);

    await user.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Reason for rejection/), 'Team offsite');
    await user.click(within(dialog).getByRole('button', { name: 'Reject request' }));

    expect(
      await screen.findByText(
        'Rejected Maya Patel’s Vacation request. Their balance hasn’t changed.',
      ),
    ).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      `/api/leave-requests/${REQUEST_ID}/decision`,
      expect.objectContaining({
        body: JSON.stringify({ decision: 'reject', reason: 'Team offsite' }),
      }),
    );
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('puts keyboard focus in the reason when Reject opens, and back on Reject when closed (#32)', async () => {
    const user = userEvent.setup();
    render(<ApprovalDecisions requests={[request()]} variant="pending" />);
    const rejectButton = screen.getByRole('button', { name: 'Reject' });
    await user.click(rejectButton);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByLabelText(/Reason for rejection/)).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(rejectButton).toHaveFocus();
  });

  it('still requires a reason before rejecting', async () => {
    respondWith(200, success('rejected', 6));
    const user = userEvent.setup();
    render(<ApprovalDecisions requests={[request()]} variant="pending" />);

    await user.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Reject request' }));

    expect(within(dialog).getByText('Add a reason so the employee knows why')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refreshes when someone else decided first (409) and says so', async () => {
    respondWith(409, failure('CONFLICT', 'This request was already approved'));
    const user = userEvent.setup();
    render(<ApprovalDecisions requests={[request()]} variant="pending" />);

    await user.click(screen.getByRole('button', { name: 'Approve' }));

    expect(
      await screen.findByText('This request was already approved. The queue has been refreshed.'),
    ).toBeInTheDocument();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('shows other errors on the card without refreshing', async () => {
    respondWith(403, failure('FORBIDDEN', 'You can’t decide this request'));
    const user = userEvent.setup();
    render(<ApprovalDecisions requests={[request()]} variant="pending" />);

    await user.click(screen.getByRole('button', { name: 'Approve' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('You can’t decide this request');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('keeps the decided tab read-only', () => {
    render(
      <ApprovalDecisions
        requests={[
          request({
            status: 'approved',
            decidedBy: USER_IDS.daniel,
            decidedAt: '2026-11-20T10:00:00Z',
            decider: { id: USER_IDS.daniel, name: 'Daniel Okafor' },
          }),
        ]}
        variant="decided"
      />,
    );
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
  });
});

describe('ApprovalCard balance shortfall', () => {
  const handlers = {
    onApprove: vi.fn().mockResolvedValue({ ok: true }),
    onReject: vi.fn().mockResolvedValue({ ok: true }),
  };

  it('warns before approving more than the balance', () => {
    render(<ApprovalCard request={request({ days: 5, balance: 3 })} {...handlers} />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Approving leaves Maya Patel 2 days short (balance 3 days, request 5 days). The balance will go negative.',
    );
  });

  it.each([
    ['within the balance', request({ days: 4, balance: 4 })],
    ['an untracked type', request({ days: 5, balance: null })],
    ['a decided request', request({ days: 5, balance: 3, status: 'approved' })],
    ['a view without balances', request({ days: 5, balance: undefined })],
  ])('shows no shortfall for %s', (_label, view) => {
    render(<ApprovalCard request={view} {...handlers} />);
    expect(screen.queryByText(/short \(balance/)).not.toBeInTheDocument();
  });

  it('has no Approve / Reject buttons without handlers', () => {
    render(<ApprovalCard request={request()} />);
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    expect(screen.queryByText(/aren’t connected/)).not.toBeInTheDocument();
  });
});
