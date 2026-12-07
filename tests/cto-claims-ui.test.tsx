import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CtoClaimQueue } from '@/components/leave/cto-claim-queue';
import { MyCtoClaims } from '@/components/leave/my-cto-claims';
import { USER_IDS } from '@/lib/mock/fixtures';
import { type CtoClaim } from '@/lib/types/domain';

/** TASK-047 — claiming CTO (the employee) and deciding claims (the reviewer). */

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
const fetchMock = vi.fn();

const claim = (fields: Partial<CtoClaim> = {}): CtoClaim => ({
  id: '00000000-0000-4000-8000-000000000a01',
  days: 1,
  workedOn: '2026-12-05',
  reason: 'Saturday cutover',
  status: 'pending',
  decidedAt: null,
  decisionReason: null,
  createdAt: '2026-12-06T01:00:00Z',
  claimant: { id: USER_IDS.maya, name: 'Maya Santos', left: false },
  decider: null,
  ...fields,
});
const ok = (data: unknown, status = 200) =>
  new Response(JSON.stringify({ success: true, data }), { status });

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

describe('MyCtoClaims (the employee)', () => {
  it('lists each claim with its status in words, and a rejected one’s reason', () => {
    render(
      <MyCtoClaims
        today="2026-12-08"
        claims={[
          claim({ id: 'a' }),
          claim({
            id: 'b',
            status: 'rejected',
            decisionReason: 'Normal shift',
            decider: { id: USER_IDS.daniel, name: 'Daniel Okafor' },
          }),
          claim({ id: 'c', status: 'approved' }),
        ]}
      />,
    );
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent(/1 day for 5 Dec 2026.*Pending/);
    expect(items[1]).toHaveTextContent(/Rejected by Daniel Okafor: “Normal shift”.*Rejected/);
    expect(items[2]).toHaveTextContent(/Credited/);
    // Only a pending claim can be withdrawn.
    expect(screen.getAllByRole('button', { name: /^Cancel the claim/ })).toHaveLength(1);
  });

  it('claims: checks the form, sends it, and says it’s waiting', async () => {
    fetchMock.mockResolvedValue(ok(claim({ days: 0.5 }), 201));
    const user = userEvent.setup();
    render(<MyCtoClaims claims={[]} today="2026-12-08" />);
    await user.click(screen.getByRole('button', { name: 'Claim CTO' }));
    const dialog = screen.getByRole('dialog', { name: 'Claim CTO' });
    await user.click(within(dialog).getByRole('button', { name: 'Send claim' }));
    expect(within(dialog).getByText('Enter the day they worked')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    await user.type(within(dialog).getByLabelText(/Day worked/), '2026-12-05');
    const days = within(dialog).getByLabelText(/Days to claim/);
    await user.clear(days);
    await user.type(days, '0.5');
    await user.type(within(dialog).getByLabelText(/What was the extra work/), 'Saturday cutover');
    await user.click(within(dialog).getByRole('button', { name: 'Send claim' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/cto-claims');
    expect(JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string)).toEqual({
      days: 0.5,
      workedOn: '2026-12-05',
      reason: 'Saturday cutover',
    });
    expect(await screen.findByText(/^Claim sent: 0\.5 days for 5 Dec 2026/)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it('cancels a pending claim', async () => {
    fetchMock.mockResolvedValue(ok({ claimId: 'a', status: 'cancelled', creditId: null }));
    const user = userEvent.setup();
    render(<MyCtoClaims claims={[claim({ id: 'a' })]} today="2026-12-08" />);
    await user.click(screen.getByRole('button', { name: 'Cancel the claim for 5 Dec 2026' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/cto-claims/a/cancel', expect.anything()),
    );
    expect(await screen.findByText('Claim for 5 Dec 2026 cancelled.')).toBeInTheDocument();
  });
});

describe('CtoClaimQueue (the reviewer)', () => {
  it('shows claims apart from leave: its own heading, and "CTO claim" in words', () => {
    render(<CtoClaimQueue claims={[claim()]} />);
    expect(screen.getByRole('heading', { name: 'CTO claims (1)' })).toBeInTheDocument();
    expect(screen.getByText('CTO claim')).toBeInTheDocument();
    expect(screen.getByText('1 day for work on 5 Dec 2026')).toBeInTheDocument();
  });

  it('renders nothing when there are no claims', () => {
    const { container } = render(<CtoClaimQueue claims={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('approves, and reject needs a reason', async () => {
    fetchMock.mockResolvedValueOnce(ok({ claimId: 'x', status: 'approved', creditId: 'c' }));
    const user = userEvent.setup();
    render(
      <CtoClaimQueue
        claims={[
          claim({ id: 'x' }),
          claim({ id: 'y', claimant: { id: USER_IDS.liam, name: 'Liam Chen', left: false } }),
        ]}
      />,
    );
    await user.click(screen.getAllByRole('button', { name: 'Approve' })[0]!);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/cto-claims/x/decision',
        expect.objectContaining({ body: JSON.stringify({ decision: 'approve' }) }),
      ),
    );
    expect(
      await screen.findByText(/^Approved Maya Santos’s CTO claim for 5 Dec 2026: 1 day credited\./),
    ).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: 'Reject' })[1]!);
    const dialog = screen.getByRole('dialog', { name: 'Reject Liam Chen’s CTO claim?' });
    await user.click(within(dialog).getByRole('button', { name: 'Reject claim' }));
    expect(within(dialog).getByText('Add a reason so they know why')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a failed reject keeps the dialog open, with the reason and the error (code review)', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: false,
          error: { code: 'RATE_LIMITED', message: 'Too many — try again soon.' },
        }),
        { status: 429 },
      ),
    );
    const user = userEvent.setup();
    render(<CtoClaimQueue claims={[claim({ id: 'z' })]} />);
    await user.click(screen.getByRole('button', { name: 'Reject' }));
    const dialog = screen.getByRole('dialog', { name: 'Reject Maya Santos’s CTO claim?' });
    await user.type(within(dialog).getByLabelText(/Reason/), 'Normal shift');
    await user.click(within(dialog).getByRole('button', { name: 'Reject claim' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Too many — try again soon.',
    );
    expect(within(dialog).getByLabelText(/Reason/)).toHaveValue('Normal shift');
    expect(refresh).toHaveBeenCalled();
  });
});
