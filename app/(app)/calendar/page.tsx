import { CalendarPlus, ChevronLeft, ChevronRight } from 'lucide-react';
import { type Metadata } from 'next';
import { LeaveCalendar } from '@/components/leave/leave-calendar';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { Button, ButtonLink, buttonVariants } from '@/components/ui/button';
import { SegmentedNav } from '@/components/ui/segmented-nav';
import { requireSession } from '@/lib/auth/session';
import { loadOrError } from '@/lib/data/load';
import { getMyCalendar, getReviewCalendar, getTeamCalendar } from '@/lib/data/team';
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
 * A month of leave (TASK-035, TASK-039, TASK-040). Everyone sees their own. The second tab
 * (`?view=team`) is a manager's direct reports, or — for HR — the people HR reviews (everyone with
 * no manager); either way with your own leave marked "You". Who and whose comes from the session,
 * scoped in SQL — `?view=team` from an employee is their own calendar.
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
  // HR's second tab is the people HR reviews; a manager's is their team (TASK-040).
  const group = view === 'team' ? (role === 'hr_admin' ? 'review' : 'team') : null;
  const requests = await loadOrError(
    () =>
      group === 'review'
        ? getReviewCalendar(user.id, range)
        : group === 'team'
          ? getTeamCalendar(user.id, range)
          : getMyCalendar(user.id, range),
    group === 'review'
      ? 'the leave of the people you review'
      : group === 'team'
        ? 'your team’s leave'
        : 'your leave',
  );
  const href = (month: ISOMonth) => calendarHref(view, month);

  return (
    <>
      <PageHeader
        title="Calendar"
        description={
          group === 'review'
            ? 'Approved and pending leave of the people you review — everyone with no manager — and yours.'
            : group === 'team'
              ? 'Your direct reports’ approved and pending leave, and yours.'
              : 'Your approved and pending leave.'
        }
      />
      {role === 'manager' || role === 'hr_admin' ? (
        <SegmentedNav
          label="Whose leave"
          items={[
            { href: calendarHref('mine', month.month), label: 'Mine' },
            {
              href: calendarHref('team', month.month),
              label: role === 'hr_admin' ? 'People I review' : 'My team',
            },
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
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        {/* A plain download link, not next/link: nothing should prefetch the file (TASK-050). */}
        <a
          href={view === 'team' ? '/api/calendar/export?view=team' : '/api/calendar/export'}
          download
          // The name starts with the visible words, for voice control (WCAG 2.5.3).
          aria-label={`Add to calendar: ${
            group === 'review'
              ? 'approved leave of the people you review, and yours'
              : group === 'team'
                ? 'your team’s approved leave, and yours'
                : 'your approved leave'
          }, from today`}
          className={buttonVariants({ variant: 'secondary' })}
        >
          <CalendarPlus aria-hidden />
          Add to calendar
        </a>
        <p className="text-sm text-fg-muted">
          Approved leave from today, as one file for your calendar app.
        </p>
      </div>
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
        view={group ?? 'mine'}
        selfId={user.id}
        month={month.month}
        today={today}
        requests={requests.data ?? []}
        error={requests.error}
      />
    </>
  );
}
