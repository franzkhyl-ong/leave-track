import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type Metadata } from 'next';
import { TeamCalendar } from '@/components/leave/team-calendar';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { Button, ButtonLink } from '@/components/ui/button';
import { requireRole } from '@/lib/auth/session';
import { loadOrError } from '@/lib/data/load';
import { getTeamCalendar } from '@/lib/data/team';
import { gridRange } from '@/lib/utils/calendar';
import { formatMonth, todayISO, type ISOMonth } from '@/lib/utils/dates';
import { resolveCalendarMonth } from '@/lib/validation/calendar';

export const metadata: Metadata = { title: 'Team calendar' };

interface CalendarPageProps {
  searchParams: Promise<{ month?: string | string[] }>;
}

const monthHref = (month: ISOMonth) => `/calendar?month=${month}`;

/**
 * A month of the manager's direct reports' leave (TASK-035). Managers only (ROUTE_ROLES, and
 * requireRole here); the team comes from the session's user id, scoped in SQL.
 */
export default async function CalendarPage({ searchParams }: CalendarPageProps) {
  const { user } = await requireRole('manager');
  const { month: asked } = await searchParams;
  const today = todayISO();
  // `?month=a&month=b` is an array: check the first, so a bad one still gets its notice.
  const view = resolveCalendarMonth(Array.isArray(asked) ? asked[0] : asked, today);
  // The whole grid, so the next and previous month's days show their leave too.
  const requests = await loadOrError(
    () => getTeamCalendar(user.id, gridRange(view.month)),
    'your team’s leave',
  );

  return (
    <>
      <PageHeader
        title="Team calendar"
        description="Your direct reports’ approved and pending leave."
      />
      {view.notice ? (
        <Alert variant="info" className="mb-4">
          {view.notice}
        </Alert>
      ) : null}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-fg">{formatMonth(view.month)}</h2>
        <nav aria-label="Months" className="flex flex-wrap gap-2">
          {view.previous ? (
            <ButtonLink
              href={monthHref(view.previous)}
              variant="secondary"
              leftIcon={<ChevronLeft aria-hidden />}
            >
              Previous<span className="sr-only"> month, {formatMonth(view.previous)}</span>
            </ButtonLink>
          ) : (
            <Button variant="secondary" disabled leftIcon={<ChevronLeft aria-hidden />}>
              Previous<span className="sr-only"> month</span>
            </Button>
          )}
          {view.month !== view.current ? (
            <ButtonLink href={monthHref(view.current)} variant="secondary">
              This month
            </ButtonLink>
          ) : null}
          {view.next ? (
            <ButtonLink href={monthHref(view.next)} variant="secondary">
              Next<span className="sr-only"> month, {formatMonth(view.next)}</span>
              <ChevronRight aria-hidden />
            </ButtonLink>
          ) : (
            <Button variant="secondary" disabled>
              Next<span className="sr-only"> month</span>
              <ChevronRight aria-hidden />
            </Button>
          )}
        </nav>
      </div>
      <TeamCalendar
        month={view.month}
        today={today}
        requests={requests.data ?? []}
        error={requests.error}
      />
    </>
  );
}
