import { type Metadata } from 'next';
import { CtoClaimQueue } from '@/components/leave/cto-claim-queue';
import { GrantCto } from '@/components/leave/grant-cto';
import { PageHeader } from '@/components/layout/page-header';
import { SegmentedNav } from '@/components/ui/segmented-nav';
import { requireRole } from '@/lib/auth/session';
import { loadOrError } from '@/lib/data/load';
import { getCtoGrantees } from '@/lib/data/cto';
import { getPendingCtoClaims } from '@/lib/data/cto-claims';
import { getTeamRequests } from '@/lib/data/team';
import { todayISO } from '@/lib/utils/dates';
import { ApprovalDecisions } from './approval-decisions';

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
  // Both tabs show counts, so load both. The scope is in the SQL (lib/data/team.ts). A queue
  // that fails shows no count, never a false 0 (#28).
  const [pending, decided, grantees] = await Promise.all([
    loadOrError(() => getTeamRequests(approver, 'pending'), 'your approval queue'),
    loadOrError(() => getTeamRequests(approver, 'decided'), 'your decisions'),
    // Who this approver may credit CTO to (TASK-046): the same scope, in SQL.
    loadOrError(() => getCtoGrantees(approver), 'the people you review'),
  ]);
  // CTO claims waiting for this approver (TASK-047): the same scope, counted with the requests.
  const claims = await loadOrError(() => getPendingCtoClaims(approver), 'CTO claims');
  const current = view === 'pending' ? pending : decided;

  return (
    <>
      <PageHeader
        title="Approvals"
        description={role === 'hr_admin' ? DESCRIPTIONS.hr_admin : DESCRIPTIONS.manager}
        actions={
          <GrantCto grantees={grantees.data ?? []} today={todayISO()} error={grantees.error} />
        }
      />
      <SegmentedNav
        label="Approval views"
        className="mb-4"
        activeHref={view === 'decided' ? '/approvals?view=decided' : '/approvals'}
        items={[
          {
            href: '/approvals',
            label: 'Pending',
            count:
              pending.data && claims.data ? pending.data.length + claims.data.length : undefined,
          },
          {
            href: '/approvals?view=decided',
            label: 'Decided',
            count: decided.data?.length,
          },
        ]}
      />
      <h2 className="sr-only">{view === 'pending' ? 'Pending requests' : 'Decided requests'}</h2>
      {view === 'pending' ? (
        <CtoClaimQueue claims={claims.data ?? []} error={claims.error} />
      ) : null}
      {/* With only CTO claims waiting, "You're all caught up" would contradict them. */}
      {view === 'pending' &&
      !current.error &&
      (current.data ?? []).length === 0 &&
      ((claims.data ?? []).length > 0 || claims.error) ? null : (
        <ApprovalDecisions
          variant={view}
          requests={current.data ?? []}
          error={current.error}
          emptyPendingDescription={
            role === 'hr_admin'
              ? 'New requests from people without a manager will appear here.'
              : undefined
          }
        />
      )}
    </>
  );
}
