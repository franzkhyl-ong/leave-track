import { CalendarPlus, SearchX } from 'lucide-react';
import { type Metadata } from 'next';
import { CancelAnnouncer } from '@/components/leave/cancel-announcer';
import { RequestList } from '@/components/leave/request-list';
import { PageHeader } from '@/components/layout/page-header';
import { ButtonLink } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Pager } from '@/components/ui/pager';
import { SegmentedNav } from '@/components/ui/segmented-nav';
import { requireSession } from '@/lib/auth/session';
import { getMyRequestCounts, getMyRequests } from '@/lib/data/leave-requests';
import { loadOrError } from '@/lib/data/load';
import { STATUS_LABELS, type LeaveStatus } from '@/lib/types/domain';
import { CURSOR_ERROR, decodeCursor } from '@/lib/validation/pagination';

export const metadata: Metadata = { title: 'My requests' };

/**
 * The tabs and the filters: four tabs fit a 320px phone (TASK-026). Cancelled requests have no
 * tab — they show under All — so `?status=cancelled` is no filter either (TASK-036 review).
 */
const TAB_STATUSES = ['pending', 'approved', 'rejected'] as const satisfies readonly LeaveStatus[];

interface RequestsPageProps {
  searchParams: Promise<{ status?: string | string[]; cursor?: string | string[] }>;
}

const single = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

function parseStatus(value: unknown): LeaveStatus | undefined {
  return TAB_STATUSES.find((status) => status === value);
}

export default async function RequestsPage({ searchParams }: RequestsPageProps) {
  const { user } = await requireSession();
  const params = await searchParams;
  const status = parseStatus(single(params.status));
  const cursorText = single(params.cursor);
  const cursor = cursorText === undefined ? undefined : decodeCursor(cursorText);

  // One page (20) and the tab counts, both from SQL — never every request (TASK-024).
  const [page, counts] = await Promise.all([
    cursor === null
      ? Promise.resolve({ data: null, error: CURSOR_ERROR })
      : loadOrError(() => getMyRequests(user.id, { status, cursor }), 'your requests'),
    loadOrError(() => getMyRequestCounts(user.id), 'your request counts'),
  ]);

  const tabs = [
    { href: '/requests', label: 'All', count: counts.data?.all },
    ...TAB_STATUSES.map((value) => ({
      href: `/requests?status=${value}`,
      label: STATUS_LABELS[value],
      count: counts.data?.[value],
    })),
  ];
  const newest = status ? `/requests?status=${status}` : '/requests';
  const next = page.data?.nextCursor;
  const older = next ? `${newest}${status ? '&' : '?'}cursor=${encodeURIComponent(next)}` : null;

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
      <CancelAnnouncer>
        <Card>
          <RequestList
            requests={page.data?.requests ?? []}
            error={page.error}
            canCancel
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
          <Pager
            of="requests"
            newestHref={cursorText === undefined ? null : newest}
            olderHref={older}
            className="border-t border-border"
          />
        </Card>
      </CancelAnnouncer>
    </>
  );
}
