import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ApprovalQueue } from '@/components/leave/approval-queue';
import { AuditTable } from '@/components/leave/audit-table';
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
