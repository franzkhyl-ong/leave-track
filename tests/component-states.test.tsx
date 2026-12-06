import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApprovalQueue } from '@/components/leave/approval-queue';
import { AuditReportNotes, AuditTable, formatRecordCount } from '@/components/leave/audit-table';
import { BalanceGrid } from '@/components/leave/balance-grid';
import { PolicyTable } from '@/components/leave/policy-table';
import { RequestList } from '@/components/leave/request-list';

/** Every collection component renders loading, empty and error states (Day 0 UI contract). */
describe('collection component states', () => {
  const cases = [
    {
      name: 'BalanceGrid',
      render: (props: { isLoading?: boolean; error?: string }) => (
        <BalanceGrid balances={[]} {...props} />
      ),
      empty: /no leave policy yet/i,
    },
    {
      name: 'RequestList',
      render: (props: { isLoading?: boolean; error?: string }) => (
        <RequestList requests={[]} {...props} />
      ),
      empty: /no leave requests yet/i,
    },
    {
      name: 'ApprovalQueue',
      render: (props: { isLoading?: boolean; error?: string }) => (
        <ApprovalQueue requests={[]} variant="pending" {...props} />
      ),
      empty: /all caught up/i,
    },
    {
      name: 'AuditTable',
      render: (props: { isLoading?: boolean; error?: string }) => (
        <AuditTable entries={[]} {...props} />
      ),
      empty: /no matching records/i,
    },
    {
      name: 'PolicyTable',
      render: (props: { isLoading?: boolean; error?: string }) => (
        <PolicyTable rows={[]} leaveTypes={[]} {...props} />
      ),
      empty: /no policies configured/i,
    },
  ];

  it.each(cases)('$name renders its empty state', ({ render: view, empty }) => {
    render(view({}));
    expect(screen.getByText(empty)).toBeInTheDocument();
  });

  it.each(cases)('$name renders a busy skeleton while loading', ({ render: view }) => {
    const { container } = render(view({ isLoading: true }));
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it.each(cases)('$name renders an error alert', ({ render: view }) => {
    render(view({ error: 'Service unavailable' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Service unavailable');
  });
});

describe('ApprovalQueue empty state', () => {
  it('tells managers about direct reports by default, and HR about people with no manager', () => {
    const { unmount } = render(<ApprovalQueue requests={[]} variant="pending" />);
    expect(screen.getByText(/from your direct reports/i)).toBeInTheDocument();
    unmount();
    render(
      <ApprovalQueue
        requests={[]}
        variant="pending"
        emptyPendingDescription="New requests from people without a manager will appear here."
      />,
    );
    expect(screen.getByText(/people without a manager/i)).toBeInTheDocument();
    expect(screen.queryByText(/direct reports/i)).not.toBeInTheDocument();
  });
});

describe('audit report notes (TASK-015)', () => {
  it('says nothing when the report is complete and nothing was deleted', () => {
    const { container } = render(<AuditReportNotes />);
    expect(container).toBeEmptyDOMElement();
  });

  it('explains the retained deleted requests (US-05 AC2)', () => {
    render(<AuditReportNotes retainedDeleted={2} />);
    expect(
      screen.getByText('2 deleted requests are kept on record but left out of this report.'),
    ).toBeInTheDocument();
  });

  it('still shows retained deletions when no records match', () => {
    render(<AuditTable entries={[]} retainedDeleted={1} />);
    expect(screen.getByText(/no matching records/i)).toBeInTheDocument();
    expect(
      screen.getByText('1 deleted request is kept on record but left out of this report.'),
    ).toBeInTheDocument();
  });

  it('counts records, and which ones a page shows (TASK-024)', () => {
    expect(formatRecordCount(1, 1, 1)).toBe('1 record');
    expect(formatRecordCount(1, 12, 12)).toBe('12 records');
    expect(formatRecordCount(1, 100, 1234)).toBe('Showing 1–100 of 1,234 records');
    expect(formatRecordCount(1201, 34, 1234)).toBe('Showing 1,201–1,234 of 1,234 records');
    // A stale page link past the end: no impossible range.
    expect(formatRecordCount(0, 0, 1234)).toBe('1,234 records — none on this page');
  });
});

describe('PolicyTable (#21)', () => {
  it('shows "No policy assigned" for a tracked type, never a 0', () => {
    render(
      <PolicyTable
        rows={[
          {
            user: { id: 'u1', name: 'New Starter', email: 'new@example.com', role: 'employee' },
            managerName: null,
            accruals: { vacation: null, unpaid: null },
          },
        ]}
        leaveTypes={[
          { id: 'vacation', name: 'Vacation', tracksBalance: true },
          { id: 'unpaid', name: 'Unpaid', tracksBalance: false },
        ]}
      />,
    );
    expect(screen.getAllByText('No policy assigned').length).toBeGreaterThan(0);
    // Unpaid has no rate, so no column at all since TASK-026 (the page says so once).
    expect(screen.queryAllByText('Not tracked')).toHaveLength(0);
    expect(screen.queryByText(/^0 d$/)).not.toBeInTheDocument();
  });
});
