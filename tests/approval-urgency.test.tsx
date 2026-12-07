import { render, screen } from '@testing-library/react';
import { ClipboardCheck } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { ApprovalCard } from '@/components/leave/approval-card';
import { AttentionLines } from '@/components/leave/attention-lines';
import { StatTile } from '@/components/leave/stat-tile';
import { urgencyLabels } from '@/lib/utils/urgency';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type TeamRequestView } from '@/lib/types/domain';

/**
 * TASK-042 — what a manager sees on a pending card: who else is off (AC1) and how urgent it is
 * (AC2). The numbers come from the server in Philippine days (tests/db/team-overlap).
 */

const request = (fields: Partial<TeamRequestView> = {}): TeamRequestView => ({
  id: '00000000-0000-4000-8000-000000000401',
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
  balance: 6,
  overlaps: [],
  waitingDays: 0,
  startsInDays: 14,
  ...fields,
});

describe('urgencyLabels (AC2)', () => {
  it.each([
    [
      { waitingDays: 2, startsInDays: 2 },
      { waiting: null, starts: null },
    ],
    [
      { waitingDays: 3, startsInDays: 2 },
      { waiting: 'Waiting 3 days', starts: null },
    ],
    [
      { waitingDays: 0, startsInDays: 1 },
      { waiting: null, starts: 'Starts tomorrow' },
    ],
    [
      { waitingDays: 0, startsInDays: 0 },
      { waiting: null, starts: 'Starts today' },
    ],
    [
      { waitingDays: 0, startsInDays: -1 },
      { waiting: null, starts: 'Started 1 day ago' },
    ],
    [
      { waitingDays: 9, startsInDays: -3 },
      { waiting: 'Waiting 9 days', starts: 'Started 3 days ago' },
    ],
  ])('%o → %o', (input, expected) => {
    expect(urgencyLabels(input)).toEqual(expected);
  });
});

describe('ApprovalCard — coverage and urgency (AC1, AC2)', () => {
  it('a pending card names who else is off, with dates and status in words', () => {
    render(
      <ApprovalCard
        request={request({
          waitingDays: 4,
          startsInDays: 1,
          overlaps: [
            {
              requestId: 'o1',
              userId: USER_IDS.daniel,
              name: 'Daniel Okafor',
              isYou: true,
              status: 'approved',
              startDate: '2026-12-21',
              endDate: '2026-12-21',
            },
            {
              requestId: 'o2',
              userId: USER_IDS.liam,
              name: 'Liam Chen',
              isYou: false,
              status: 'pending',
              startDate: '2026-12-22',
              endDate: '2026-12-23',
            },
          ],
        })}
      />,
    );
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === 'P' &&
          element.textContent ===
            'Also off: You · 21 Dec 2026 (approved); Liam Chen · 22 Dec – 23 Dec 2026 (pending)',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Waiting 4 days')).toBeInTheDocument();
    expect(screen.getByText('Starts tomorrow')).toBeInTheDocument();
  });

  it('nothing extra when no one else is off and it isn’t urgent', () => {
    render(<ApprovalCard request={request()} />);
    expect(screen.queryByText(/Also off/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Waiting|Starts|Started/)).not.toBeInTheDocument();
  });

  it('a decided card never shows them, whatever the numbers', () => {
    render(
      <ApprovalCard
        request={request({
          status: 'approved',
          decidedBy: USER_IDS.daniel,
          decidedAt: '2026-11-19T02:00:00Z',
          decider: { id: USER_IDS.daniel, name: 'Daniel Okafor' },
          waitingDays: 10,
          startsInDays: -2,
          overlaps: [
            {
              requestId: 'o3',
              userId: USER_IDS.liam,
              name: 'Liam Chen',
              isYou: false,
              status: 'approved',
              startDate: '2026-12-22',
              endDate: '2026-12-22',
            },
          ],
        })}
      />,
    );
    expect(screen.queryByText(/Also off|Waiting|Started/)).not.toBeInTheDocument();
  });
});

describe('AttentionLines — the manager dashboard tile (TASK-043 AC1)', () => {
  it('says how many wait and start by tomorrow, in words', () => {
    render(<AttentionLines summary={{ waitingCount: 2, soonCount: 1 }} />);
    expect(screen.getByRole('list')).toHaveTextContent('2 waiting 3+ days1 starts by tomorrow');
    expect(screen.getByText('1 starts by tomorrow')).toBeInTheDocument();
  });

  it('plural "start", and only the lines that apply', () => {
    render(<AttentionLines summary={{ waitingCount: 0, soonCount: 3 }} />);
    expect(screen.getByText('3 start by tomorrow')).toBeInTheDocument();
    expect(screen.queryByText(/waiting/)).not.toBeInTheDocument();
  });

  it('nothing at all when nothing needs attention', () => {
    const { container } = render(<AttentionLines summary={{ waitingCount: 0, soonCount: 0 }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('sits inside the tile’s one link, which still goes to Approvals', () => {
    render(
      <StatTile
        label="Awaiting your decision"
        value={6}
        hint="Open approvals"
        href="/approvals"
        icon={ClipboardCheck}
        details={<AttentionLines summary={{ waitingCount: 2, soonCount: 1 }} />}
      />,
    );
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', '/approvals');
    expect(link).toHaveTextContent(/2 waiting 3\+ days/);
  });
});

describe('ApprovalCard layout (owner’s review of the queue)', () => {
  it('a pending card shows no "Pending" pill — the tab says so — but a decided one keeps its status', () => {
    const { unmount } = render(<ApprovalCard request={request()} />);
    expect(screen.queryByText('Pending')).not.toBeInTheDocument();
    unmount();
    render(
      <ApprovalCard
        request={request({
          status: 'approved',
          decidedBy: USER_IDS.daniel,
          decidedAt: '2026-11-19T02:00:00Z',
          decider: { id: USER_IDS.daniel, name: 'Daniel Okafor' },
        })}
      />,
    );
    expect(screen.getByText('Approved', { selector: 'span' })).toBeInTheDocument();
  });

  it('one order: reason, then notices, then the footer with Submitted, Details and the actions', () => {
    render(
      <ApprovalCard
        request={request({
          balance: 0.25,
          days: 1,
          overlaps: [
            {
              requestId: 'o1',
              userId: USER_IDS.liam,
              name: 'Liam Chen',
              isYou: false,
              status: 'pending',
              startDate: '2026-12-21',
              endDate: '2026-12-21',
            },
          ],
        })}
        onApprove={async () => ({ ok: true })}
        onReject={async () => ({ ok: true })}
      />,
    );
    const text = screen.getByRole('article').textContent ?? '';
    const order = [
      'Family holiday',
      'Also off:',
      'Short by 0.75 days',
      'Submitted',
      'Details',
      'Reject',
      'Approve',
    ];
    const positions = order.map((part) => text.indexOf(part));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(
      screen.getByText(
        'Short by 0.75 days: balance 0.25 days, request 1 day. Approving takes it negative.',
      ),
    ).toBeInTheDocument();
  });
});
