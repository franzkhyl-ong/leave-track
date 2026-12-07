import { ArrowLeft } from 'lucide-react';
import { type Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CancelAnnouncer } from '@/components/leave/cancel-announcer';
import { RequestDetails } from '@/components/leave/request-details';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { ButtonLink } from '@/components/ui/button';
import { requireSession } from '@/lib/auth/session';
import { loadOrError } from '@/lib/data/load';
import { getRequestDetails } from '@/lib/data/request-details';
import { requestIdSchema } from '@/lib/validation/decision';

// Never a name or a leave type in the title: it lands in browser history.
export const metadata: Metadata = { title: 'Leave request' };

interface RequestPageProps {
  params: Promise<{ id: string }>;
}

/**
 * One leave request (TASK-041), linked from the calendar, My requests, approval cards and the
 * audit report. Who may see it is decided in SQL from the session: the requester, their manager,
 * whoever decided it, and HR. Anyone else — like an unknown, malformed or deleted id — gets the
 * same "Request not found", so the page never reveals that a request exists. `requests/new` is
 * a static segment and wins over this one.
 */
export default async function RequestPage({ params }: RequestPageProps) {
  const { user, role } = await requireSession();
  const id = requestIdSchema.safeParse((await params).id);
  if (!id.success) notFound();
  const details = await loadOrError(() => getRequestDetails(user.id, id.data), 'this request');
  if (details.error !== null) {
    return (
      <>
        <PageHeader title="Leave request" />
        <Alert variant="error" title="Couldn’t load this request">
          {details.error}
        </Alert>
      </>
    );
  }
  if (!details.data) notFound();
  const { request } = details.data;
  const own = request.requester.id === user.id;
  // Where this request lives for you: your list, HR's history of the person, your team's calendar
  // — or, for a decider who no longer manages them, the decisions you made (code review).
  const back = own
    ? { href: '/requests', label: 'My requests' }
    : role === 'hr_admin'
      ? { href: `/audit?userId=${request.requester.id}`, label: 'Their audit history' }
      : details.data.isManager
        ? {
            href: `/calendar?view=team&month=${request.startDate.slice(0, 7)}`,
            label: 'Team calendar',
          }
        : { href: '/approvals?view=decided', label: 'Your decisions' };

  return (
    <>
      <PageHeader
        title={`${request.leaveType.name} request`}
        description={own ? 'Your request' : `${request.requester.name}’s request`}
        actions={
          <ButtonLink href={back.href} variant="secondary" leftIcon={<ArrowLeft aria-hidden />}>
            {back.label}
          </ButtonLink>
        }
      />
      <CancelAnnouncer>
        <RequestDetails details={details.data} viewerId={user.id} />
      </CancelAnnouncer>
    </>
  );
}
