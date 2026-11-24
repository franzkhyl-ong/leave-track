import { CalendarPlus, SearchX } from 'lucide-react';
import { type Metadata } from 'next';
import { RequestList } from '@/components/leave/request-list';
import { PageHeader } from '@/components/layout/page-header';
import { ButtonLink } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { SegmentedNav } from '@/components/ui/segmented-nav';
import { requireSession } from '@/lib/auth/session';
import { getMyRequests } from '@/lib/mock';
import { LEAVE_STATUSES, STATUS_LABELS, type LeaveStatus } from '@/lib/types/domain';

export const metadata: Metadata = { title: 'My requests' };

interface RequestsPageProps {
  searchParams: Promise<{ status?: string | string[] }>;
}

function parseStatus(value: unknown): LeaveStatus | undefined {
  return LEAVE_STATUSES.find((status) => status === value);
}

export default async function RequestsPage({ searchParams }: RequestsPageProps) {
  const { user } = await requireSession();
  const status = parseStatus((await searchParams).status);
  const all = getMyRequests(user.id);
  const requests = status ? all.filter((request) => request.status === status) : all;

  const tabs = [
    { href: '/requests', label: 'All', count: all.length },
    ...LEAVE_STATUSES.map((value) => ({
      href: `/requests?status=${value}`,
      label: STATUS_LABELS[value],
      count: all.filter((request) => request.status === value).length,
    })),
  ];

  return (
    <>
      <PageHeader
        title="My requests"
        description="Every leave request you’ve submitted, newest first."
        actions={
          <ButtonLink href="/requests/new" leftIcon={<CalendarPlus aria-hidden />}>
            Request leave
          </ButtonLink>
        }
      />
      <SegmentedNav
        label="Filter by status"
        items={tabs}
        activeHref={status ? `/requests?status=${status}` : '/requests'}
        className="mb-4"
      />
      <h2 className="sr-only">{status ? `${STATUS_LABELS[status]} requests` : 'All requests'}</h2>
      <Card>
        <RequestList
          requests={requests}
          empty={
            status ? (
              <EmptyState
                icon={SearchX}
                title={`No ${STATUS_LABELS[status].toLowerCase()} requests`}
                description="Try another filter."
              />
            ) : undefined
          }
        />
      </Card>
    </>
  );
}
