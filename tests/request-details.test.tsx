import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApprovalCard } from '@/components/leave/approval-card';
import { AuditTable } from '@/components/leave/audit-table';
import { RequestDetails } from '@/components/leave/request-details';
import { RequestList } from '@/components/leave/request-list';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import {
  type AuditEntryView,
  type LeaveRequestView,
  type RequestDetails as Details,
} from '@/lib/types/domain';

/**
 * TASK-041 — a request's own page (AC1, AC3) and the links that open it (AC4). Who may see it is
 * decided in SQL: tests/db/request-details.db.test.ts.
 */

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const ID = '00000000-0000-4000-8000-000000000401';
const daniel = { id: USER_IDS.daniel, name: 'Daniel Okafor' };

const request = (fields: Partial<LeaveRequestView> = {}): LeaveRequestView => ({
  id: ID,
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

const details = (fields: Partial<Details> = {}): Details => ({
  request: request(),
  history: [
    {
      id: 'h1',
      action: 'submitted',
      occurredAt: '2026-11-18T09:12:00.000Z',
      actor: { id: USER_IDS.maya, name: 'Maya Santos', role: 'employee' },
    },
  ],
  canCancel: false,
  canReview: false,
  isManager: false,
  ...fields,
});

describe('RequestDetails (AC1, AC3)', () => {
  it('your own pending request: the facts in words, its history in PHT, and Cancel', () => {
    render(<RequestDetails details={details({ canCancel: true })} viewerId={USER_IDS.maya} />);
    expect(screen.getByText('Pending')).toBeInTheDocument();
    expect(screen.getByText('21 Dec – 24 Dec 2026')).toBeInTheDocument();
    expect(screen.getByText('“Family holiday”')).toBeInTheDocument();
    // Leave counts calendar days, weekends included — never "working days" (TASK-042).
    expect(screen.getByText('Days')).toBeInTheDocument();
    expect(screen.queryByText(/Working days/)).not.toBeInTheDocument();
    expect(screen.getByText('Awaiting a decision')).toBeInTheDocument();
    // Your own: no "Requested by" line, and the history says "you".
    expect(screen.queryByText('Requested by')).not.toBeInTheDocument();
    const history = screen.getByRole('list');
    expect(within(history).getByText(/by you/)).toBeInTheDocument();
    expect(within(history).getByText('18 Nov 2026, 17:12 PHT')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Cancel request: Vacation · 21 Dec – 24 Dec 2026' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Review/ })).not.toBeInTheDocument();
  });

  it('a report’s pending request: who asked, and Review in Approvals — never Cancel', () => {
    render(<RequestDetails details={details({ canReview: true })} viewerId={USER_IDS.daniel} />);
    expect(screen.getByText('Requested by').nextSibling).toHaveTextContent('Maya Santos');
    expect(screen.getByRole('link', { name: 'Review in Approvals' })).toHaveAttribute(
      'href',
      '/approvals',
    );
    expect(screen.queryByRole('button', { name: /Cancel request/ })).not.toBeInTheDocument();
  });

  it('a rejected request: who decided, when, and why; no actions', () => {
    render(
      <RequestDetails
        details={details({
          request: request({
            status: 'rejected',
            decidedBy: daniel.id,
            decider: daniel,
            decidedAt: '2026-11-19T02:00:00.000Z',
            decisionReason: 'Quarter-end close',
          }),
        })}
        viewerId={USER_IDS.maya}
      />,
    );
    expect(
      screen.getByText(/Rejected by Daniel Okafor on 19 Nov 2026, 10:00 PHT — “Quarter-end close”/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('a cancelled request names who cancelled it; a leaver is marked "Left"', () => {
    render(
      <RequestDetails
        details={details({
          request: request({
            status: 'cancelled',
            cancelledAt: '2026-11-20T01:00:00.000Z',
            requester: {
              id: USER_IDS.maya,
              name: 'Maya Santos',
              email: 'maya@example.com',
              left: true,
            },
          }),
        })}
        viewerId={USER_IDS.daniel}
      />,
    );
    expect(screen.getByText('Cancelled', { selector: 'span' })).toBeInTheDocument();
    expect(
      screen.getByText(/Cancelled by Maya Santos on 20 Nov 2026, 09:00 PHT/),
    ).toBeInTheDocument();
    expect(screen.getByText('Left')).toBeInTheDocument();
  });

  it('the history is a timeline: each step in words, oldest first, icons hidden (TASK-043)', () => {
    render(
      <RequestDetails
        details={details({
          request: request({
            status: 'approved',
            decidedBy: daniel.id,
            decider: daniel,
            decidedAt: '2026-11-19T02:00:00.000Z',
          }),
          history: [
            {
              id: 'h1',
              action: 'submitted',
              occurredAt: '2026-11-18T09:12:00.000Z',
              actor: { id: USER_IDS.maya, name: 'Maya Santos', role: 'employee' },
            },
            {
              id: 'h2',
              action: 'approved',
              occurredAt: '2026-11-19T02:00:00.000Z',
              actor: { id: daniel.id, name: 'Daniel Okafor', role: 'manager' },
            },
          ],
        })}
        viewerId={USER_IDS.maya}
      />,
    );
    const steps = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(steps.map((step) => step.textContent)).toEqual([
      'Submitted by you (Employee)18 Nov 2026, 17:12 PHT',
      'Approved by Daniel Okafor (Manager)19 Nov 2026, 10:00 PHT',
    ]);
  });

  it('an approved request offers "Add to calendar" — a plain download, named for what it adds (TASK-044)', () => {
    render(
      <RequestDetails
        details={details({
          request: request({
            status: 'approved',
            decidedBy: daniel.id,
            decider: daniel,
            decidedAt: '2026-11-19T02:00:00.000Z',
          }),
        })}
        viewerId={USER_IDS.maya}
      />,
    );
    const link = screen.getByRole('link', {
      name: 'Add to calendar: Vacation leave, 21 Dec – 24 Dec 2026',
    });
    expect(link).toHaveAttribute('href', `/api/leave-requests/${ID}/calendar`);
    expect(link).toHaveAttribute('download');
  });

  it('pending, rejected and cancelled requests offer no calendar file', () => {
    for (const status of ['pending', 'rejected', 'cancelled'] as const) {
      const { unmount } = render(
        <RequestDetails
          details={details({ request: request({ status }) })}
          viewerId={USER_IDS.maya}
        />,
      );
      expect(screen.queryByRole('link', { name: /^Add to calendar/ })).not.toBeInTheDocument();
      unmount();
    }
  });

  it('half days are said in words', () => {
    render(
      <RequestDetails
        details={details({ request: request({ startHalfDay: true, endHalfDay: true }) })}
        viewerId={USER_IDS.maya}
      />,
    );
    expect(screen.getByText('starts at midday, ends at midday')).toBeInTheDocument();
  });
});

describe('links to a request (AC4)', () => {
  it('My requests: the type opens the request, named with its dates', () => {
    render(<RequestList requests={[request()]} />);
    expect(
      screen.getAllByRole('link', { name: 'Vacation request, 21 Dec – 24 Dec 2026' })[0],
    ).toHaveAttribute('href', `/requests/${ID}`);
  });

  it('an approval card has a Details link', () => {
    render(<ApprovalCard request={request()} />);
    expect(
      screen.getByRole('link', { name: 'Details of Maya Santos’s request, 21 Dec – 24 Dec 2026' }),
    ).toHaveAttribute('href', `/requests/${ID}`);
  });

  it('the audit report’s request cell opens the request', () => {
    const entry: AuditEntryView = {
      id: 'a1',
      leaveRequestId: ID,
      actorId: USER_IDS.maya,
      action: 'submitted',
      occurredAt: '2026-11-18T09:12:00.000Z',
      actor: { id: USER_IDS.maya, name: 'Maya Santos', role: 'employee' },
      employee: { id: USER_IDS.maya, name: 'Maya Santos' },
      request: {
        id: ID,
        startDate: '2026-12-21',
        endDate: '2026-12-24',
        status: 'pending',
        decidedBy: null,
        decidedAt: null,
        leaveType: { id: LEAVE_TYPE_IDS.vacation, name: 'Vacation', tracksBalance: true },
        decider: null,
      },
    };
    render(<AuditTable entries={[entry]} />);
    expect(
      screen.getAllByRole('link', { name: /Vacation\s*21 Dec – 24 Dec 2026/ })[0],
    ).toHaveAttribute('href', `/requests/${ID}`);
  });
});
