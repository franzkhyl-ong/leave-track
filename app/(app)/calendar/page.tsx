import { ChevronLeft, ChevronRight } from 'lucide-react';
import { type Metadata } from 'next';
import { LeaveCalendar } from '@/components/leave/leave-calendar';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { Button, ButtonLink } from '@/components/ui/button';
import { SegmentedNav } from '@/components/ui/segmented-nav';
import { requireSession } from '@/lib/auth/session';
import { loadOrError } from '@/lib/data/load';
import { getMyCalendar, getTeamCalendar } from '@/lib/data/team';
import { gridRange } from '@/lib/utils/calendar';
import { formatMonth, todayISO, type ISOMonth } from '@/lib/utils/dates';
import {
  resolveCalendarMonth,
  resolveCalendarView,
  type CalendarView,
} from '@/lib/validation/calendar';

export const metadata: Metadata = { title: 'Calendar' };

interface CalendarPageProps {
  searchParams: Promise<{ month?: string | string[]; view?: string | string[] }>;
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** Mine is the default, so it keeps the shortest address. */
function calendarHref(view: CalendarView, month: ISOMonth): string {
  return view === 'team' ? `/calendar?view=team&month=${month}` : `/calendar?month=${month}`;
}

/**
 * A month of leave (TASK-035, TASK-039). Everyone sees their own; managers also get their direct
 * reports' (and their own, marked "You") on the My team tab. Who and whose comes from the session,
 * scoped in SQL — `?view=team` from anyone but a manager is their own calendar.
 */
export default async function CalendarPage({ searchParams }: CalendarPageProps) {
  const { user, role } = await requireSession();
  const params = await searchParams;
  const today = todayISO();
  const view = resolveCalendarView(first(params.view), role);
  // `?month=a&month=b` is an array: check the first, so a bad one still gets its notice.
  const month = resolveCalendarMonth(first(params.month), today);
  // The whole grid, so the next and previous month's days show their leave too.
  const range = gridRange(month.month);
  const requests = await loadOrError(
    () => (view === 'team' ? getTeamCalendar(user.id, range) : getMyCalendar(user.id, range)),
    view === 'team' ? 'your team’s leave' : 'your leave',
  );
  const href = (month: ISOMonth) => calendarHref(view, month);

  return (
    <>
      <PageHeader
        title="Calendar"
        description={
          view === 'team'
            ? 'Your direct reports’ approved and pending leave, and yours.'
            : 'Your approved and pending leave.'
        }
      />
      {role === 'manager' ? (
        <SegmentedNav
          label="Whose leave"
          items={[
            { href: calendarHref('mine', month.month), label: 'Mine' },
            { href: calendarHref('team', month.month), label: 'My team' },
          ]}
          activeHref={calendarHref(view, month.month)}
          className="mb-4"
        />
      ) : null}
      {month.notice ? (
        <Alert variant="info" className="mb-4">
          {month.notice}
        </Alert>
      ) : null}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-fg">{formatMonth(month.month)}</h2>
        <nav aria-label="Months" className="flex flex-wrap gap-2">
          {month.previous ? (
            <ButtonLink
              href={href(month.previous)}
              variant="secondary"
              leftIcon={<ChevronLeft aria-hidden />}
            >
              Previous<span className="sr-only"> month, {formatMonth(month.previous)}</span>
            </ButtonLink>
          ) : (
            <Button variant="secondary" disabled leftIcon={<ChevronLeft aria-hidden />}>
              Previous<span className="sr-only"> month</span>
            </Button>
          )}
          {month.month !== month.current ? (
            <ButtonLink href={href(month.current)} variant="secondary">
              This month
            </ButtonLink>
          ) : null}
          {month.next ? (
            <ButtonLink href={href(month.next)} variant="secondary">
              Next<span className="sr-only"> month, {formatMonth(month.next)}</span>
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
      <LeaveCalendar
        view={view}
        selfId={user.id}
        month={month.month}
        today={today}
        requests={requests.data ?? []}
        error={requests.error}
      />
    </>
  );
}
