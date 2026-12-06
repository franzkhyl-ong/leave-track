import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PolicyTable } from '@/components/leave/policy-table';
import { SegmentedNav } from '@/components/ui/segmented-nav';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type LeaveType, type PolicyRow } from '@/lib/types/domain';

/** TASK-026 — UI polish: status tabs on phones, false-zero counts, Leave policies without Unpaid. */

const requireRole = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/session', () => ({ requireRole }));
const getTeamRequests = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/team', () => ({ getTeamRequests }));
vi.mock('@/lib/monitoring/sentry', () => ({ captureError: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const TABS = [
  { href: '/requests', label: 'All', count: 4 },
  { href: '/requests?status=pending', label: 'Pending', count: 1 },
  { href: '/requests?status=approved', label: 'Approved', count: 2 },
  { href: '/requests?status=rejected', label: 'Rejected', count: 1 },
];

describe('SegmentedNav (AC4: every tab visible on a phone)', () => {
  it('lays four tabs out as a two-column grid on phones and a row from sm, no sideways scroll', () => {
    render(<SegmentedNav label="Filter by status" items={TABS} activeHref="/requests" />);
    const nav = screen.getByRole('navigation', { name: 'Filter by status' });
    expect(nav.className).not.toMatch(/overflow-x/);
    const list = within(nav).getByRole('list');
    expect(list.className).toMatch(/\bgrid\b/);
    expect(list.className).toMatch(/\bgrid-cols-2\b/);
    expect(list.className).toMatch(/\bsm:inline-flex\b/);
    for (const link of within(nav).getAllByRole('link')) {
      expect(link.className).toMatch(/\bh-10\b/); // 40px targets
    }
    expect(within(nav).getByRole('link', { name: /All/ })).toHaveAttribute('aria-current', 'page');
  });

  it('keeps two or three tabs in one row', () => {
    const { rerender } = render(
      <SegmentedNav label="Views" items={TABS.slice(0, 2)} activeHref="/requests" />,
    );
    expect(screen.getByRole('list').className).toMatch(/\bgrid-cols-2\b/);
    rerender(<SegmentedNav label="Views" items={TABS.slice(0, 3)} activeHref="/requests" />);
    expect(screen.getByRole('list').className).toMatch(/\bgrid-cols-3\b/);
  });

  it('shows no count at all when it is unknown', () => {
    render(
      <SegmentedNav
        label="Views"
        items={[{ href: '/a', label: 'Pending', count: undefined }]}
        activeHref="/a"
      />,
    );
    expect(screen.getByRole('link', { name: 'Pending' }).textContent).toBe('Pending');
  });
});

describe('Approvals tabs (AC2, #28): a queue that fails shows no count, never 0', () => {
  beforeEach(() => {
    requireRole.mockResolvedValue({ user: { id: USER_IDS.daniel }, role: 'manager' });
    getTeamRequests.mockReset();
  });

  it('pending failed, decided loaded → Pending has no number, Decided has its own', async () => {
    getTeamRequests.mockImplementation(async (_: unknown, view: string) => {
      if (view === 'pending') throw new Error('connection terminated');
      return [];
    });
    const { default: ApprovalsPage } = await import('@/app/(app)/approvals/page');
    render(await ApprovalsPage({ searchParams: Promise.resolve({}) }));
    const tabs = screen.getByRole('navigation', { name: 'Approval views' });
    expect(within(tabs).getByRole('link', { name: /Pending/ }).textContent).toBe('Pending');
    expect(within(tabs).getByRole('link', { name: /Decided/ }).textContent).toBe('Decided0');
    expect(screen.getByText(/Couldn’t load your approval queue/)).toBeInTheDocument();
  });
});

describe('Leave policies (AC6): only leave types with a rate', () => {
  const TYPES: LeaveType[] = [
    { id: LEAVE_TYPE_IDS.vacation, name: 'Vacation', tracksBalance: true },
    { id: LEAVE_TYPE_IDS.sick, name: 'Sick', tracksBalance: true },
    { id: LEAVE_TYPE_IDS.unpaid, name: 'Unpaid', tracksBalance: false },
  ];
  const ROW: PolicyRow = {
    user: { id: USER_IDS.maya, name: 'Maya Santos', email: 'maya@example.com', role: 'employee' },
    managerName: 'Daniel Okafor',
    accruals: {
      [LEAVE_TYPE_IDS.vacation]: 1.25,
      [LEAVE_TYPE_IDS.sick]: null,
      [LEAVE_TYPE_IDS.unpaid]: null,
    },
  };

  it('has Vacation and Sick columns, no Unpaid and no "Not tracked"', () => {
    render(<PolicyTable rows={[ROW]} leaveTypes={TYPES} />);
    expect(screen.getAllByText('Vacation / month').length).toBeGreaterThan(0);
    expect(screen.queryAllByText(/Unpaid/)).toHaveLength(0);
    expect(screen.queryAllByText('Not tracked')).toHaveLength(0);
    expect(screen.getAllByText('No policy assigned').length).toBeGreaterThan(0); // Sick: none yet
  });
});
