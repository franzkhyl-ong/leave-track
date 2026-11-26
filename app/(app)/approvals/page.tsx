import { type Metadata } from 'next';
import { ApprovalQueue } from '@/components/leave/approval-queue';
import { PageHeader } from '@/components/layout/page-header';
import { SegmentedNav } from '@/components/ui/segmented-nav';
import { requireRole } from '@/lib/auth/session';
import { loadOrError } from '@/lib/data/load';
import { getTeamRequests } from '@/lib/data/team';

export const metadata: Metadata = { title: 'Approvals' };

interface ApprovalsPageProps {
  searchParams: Promise<{ view?: string | string[] }>;
}

const DESCRIPTIONS = {
  manager: 'Requests from your direct reports. Other teams’ requests never appear here.',
  hr_admin:
    'Requests from people without a manager — including managers. Your own requests go to another HR admin.',
} as const;

export default async function ApprovalsPage({ searchParams }: ApprovalsPageProps) {
  const { user, role } = await requireRole('manager', 'hr_admin');
  const view = (await searchParams).view === 'decided' ? 'decided' : 'pending';
  const approver = { id: user.id, role };
  // Both tabs show counts, so load both. The scope is in the SQL (lib/data/team.ts).
  const [pending, decided] = await Promise.all([
    loadOrError(() => getTeamRequests(approver, 'pending'), 'approval queue'),
    loadOrError(() => getTeamRequests(approver, 'decided'), 'decisions'),
  ]);
  const current = view === 'pending' ? pending : decided;

  return (
    <>
      <PageHeader
        title="Approvals"
        description={role === 'hr_admin' ? DESCRIPTIONS.hr_admin : DESCRIPTIONS.manager}
      />
      <SegmentedNav
        label="Approval views"
        className="mb-4"
        activeHref={view === 'decided' ? '/approvals?view=decided' : '/approvals'}
        items={[
          { href: '/approvals', label: 'Pending', count: pending.data?.length ?? 0 },
          {
            href: '/approvals?view=decided',
            label: 'Decided',
            count: decided.data?.length ?? 0,
          },
        ]}
      />
      <h2 className="sr-only">{view === 'pending' ? 'Pending requests' : 'Decided requests'}</h2>
      {/* TASK-014: pass onApprove / onReject. */}
      <ApprovalQueue
        variant={view}
        requests={current.data ?? []}
        error={current.error}
        emptyPendingDescription={
          role === 'hr_admin'
            ? 'New requests from people without a manager will appear here.'
            : undefined
        }
      />
    </>
  );
}
