import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CancelAnnouncer } from '@/components/leave/cancel-announcer';
import { RequestList } from '@/components/leave/request-list';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type LeaveRequestView } from '@/lib/types/domain';

/** TASK-036 — "Cancel request" on My requests: who sees it, the dialog, and what it sends. */

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const fetchMock = vi.fn();

let nextId = 1;
const request = (fields: Partial<LeaveRequestView> = {}): LeaveRequestView => ({
  id: `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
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
  requester: { id: USER_IDS.maya, name: 'Maya Santos', email: 'maya@example.com' },
  leaveType: { id: LEAVE_TYPE_IDS.vacation, name: 'Vacation', tracksBalance: true },
  days: 4,
  decider: null,
  ...fields,
});

const respond = (status: number, body: unknown) =>
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));

// jsdom has no modal dialogs; the confirmation only needs open/close to toggle `open`.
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
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

/** ResponsiveTable renders a table and phone cards; the first copy is the table's. */
const cancelButtons = () => screen.queryAllByRole('button', { name: /^Cancel request:/ });

describe('Cancel request (TASK-036)', () => {
  it('appears on pending rows only, and only where the list allows it', () => {
    const rows = [
      request(),
      request({
        status: 'approved',
        decidedBy: USER_IDS.daniel,
        decidedAt: '2026-11-20T01:00:00Z',
      }),
      request({ status: 'cancelled', cancelledAt: '2026-11-21T02:00:00Z' }),
    ];
    const { unmount } = render(<RequestList requests={rows} />);
    expect(cancelButtons()).toHaveLength(0); // the dashboard's list: read-only
    unmount();

    render(<RequestList requests={rows} canCancel />);
    // One pending row, shown in the table and in the phone cards.
    expect(cancelButtons()).toHaveLength(2);
    expect(cancelButtons()[0]).toHaveAccessibleName(
      'Cancel request: Vacation · 21 Dec – 24 Dec 2026',
    );
  });

  it('shows a cancelled request as Cancelled, with when — kept, not removed (AC1)', () => {
    render(
      <RequestList
        requests={[request({ status: 'cancelled', cancelledAt: '2026-11-21T02:00:00Z' })]}
      />,
    );
    expect(screen.getAllByText('Cancelled').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Cancelled on 21 Nov 2026').length).toBeGreaterThan(0);
  });

  it('asks first; "Keep it" sends nothing', () => {
    render(<RequestList requests={[request()]} canCancel />);
    fireEvent.click(cancelButtons()[0]!);
    const dialog = screen.getByRole('dialog', { name: 'Cancel this request?' });
    expect(dialog).toHaveTextContent('It stays in your history and the audit log');
    // Opened from the phone card's right-aligned value column, it must not inherit that (validate).
    expect(dialog).toHaveClass('text-left');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts an empty body to the request’s cancel endpoint, then refreshes the page', async () => {
    const pending = request();
    respond(200, {
      success: true,
      data: { requestId: pending.id, status: 'cancelled', cancelledAt: '2026-12-07T02:00:00Z' },
    });
    render(
      <CancelAnnouncer>
        <RequestList requests={[pending]} canCancel />
      </CancelAnnouncer>,
    );
    fireEvent.click(cancelButtons()[0]!);
    const dialog = screen.getByRole('dialog', { name: 'Cancel this request?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel request' }));

    await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
    // The button is about to disappear: the result is said, and focus waits on it (#66).
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Request cancelled: Vacation · 21 Dec – 24 Dec 2026');
    await waitFor(() => expect(status.closest('[tabindex="-1"]')).toHaveFocus());
    expect(fetchMock).toHaveBeenCalledWith(`/api/leave-requests/${pending.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
  });

  it('keeps the dialog open with the server’s message when it can’t cancel', async () => {
    respond(409, {
      success: false,
      error: { code: 'CONFLICT', message: 'This request was already approved' },
    });
    render(<RequestList requests={[request()]} canCancel />);
    fireEvent.click(cancelButtons()[0]!);
    const dialog = screen.getByRole('dialog', { name: 'Cancel this request?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel request' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'This request was already approved',
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it('says so when LeaveTrack can’t be reached', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<RequestList requests={[request()]} canCancel />);
    fireEvent.click(cancelButtons()[0]!);
    const dialog = screen.getByRole('dialog', { name: 'Cancel this request?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel request' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/couldn’t reach LeaveTrack/);
  });
});

describe('the Days column (TASK-049)', () => {
  it('is a bare number — the header says what it counts', () => {
    render(<RequestList requests={[request({ days: 4 }), request({ days: 0.5 })]} />);
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(within(rows[0]!).getByText('4')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('0.5')).toBeInTheDocument();
    for (const row of rows) expect(row).not.toHaveTextContent(/\d days?\b/);
  });
});
