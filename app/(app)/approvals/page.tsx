import { type Metadata } from 'next';
import { ApprovalQueue } from '@/components/leave/approval-queue';
import { PageHeader } from '@/components/layout/page-header';
import { SegmentedNav } from '@/components/ui/segmented-nav';
import { requireRole } from '@/lib/auth/session';
import { getTeamRequests } from '@/lib/mock';

export const metadata: Metadata = { title: 'Approvals' };

interface ApprovalsPageProps {
  searchParams: Promise<{ view?: string | string[] }>;
}

export default async function ApprovalsPage({ searchParams }: ApprovalsPageProps) {
  const { user } = await requireRole('manager');
  const view = (await searchParams).view === 'decided' ? 'decided' : 'pending';
  // Day 1 (TASK-013): replace with a query that filters manager_id in SQL.
  const pending = getTeamRequests(user.id, 'pending');
  const decided = getTeamRequests(user.id, 'decided');

  return (
    <>
      <PageHeader
        title="Approvals"
        description="Requests from your direct reports. Other teams’ requests never appear here."
      />
      <SegmentedNav
        label="Approval views"
        className="mb-4"
        activeHref={view === 'decided' ? '/approvals?view=decided' : '/approvals'}
        items={[
          { href: '/approvals', label: 'Pending', count: pending.length },
          { href: '/approvals?view=decided', label: 'Decided', count: decided.length },
        ]}
      />
      <h2 className="sr-only">{view === 'pending' ? 'Pending requests' : 'Decided requests'}</h2>
      {/* Day 1 (TASK-014): pass onApprove / onReject server actions. */}
      <ApprovalQueue variant={view} requests={view === 'pending' ? pending : decided} />
    </>
  );
}
