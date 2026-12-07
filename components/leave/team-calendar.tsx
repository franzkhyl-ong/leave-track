import { CalendarDays, Check, Clock, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { LeaveTypeTag } from '@/components/leave/leave-type-tag';
import { StatusBadge } from '@/components/leave/status-badge';
import { Alert } from '@/components/ui/alert';
import { Avatar } from '@/components/ui/avatar';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { type ISODate, type LeaveRequestView, type LeaveStatus } from '@/lib/types/domain';
import {
  buildMonth,
  dayPart,
  overlapsMonth,
  type CalendarEntry,
  type DayPart,
} from '@/lib/utils/calendar';
import { cn } from '@/lib/utils/cn';
import { formatDateRange, formatLongDate, formatMonth, type ISOMonth } from '@/lib/utils/dates';

/**
 * The team calendar (TASK-035): a month grid from 768px, a day-by-day list on phones. Status is
 * an icon plus words (the legend, the list, and screen-reader text in each grid entry), never
 * colour alone; the leave type is named in the lists, so the grid carries no type colour at all.
 * Data arrives via props — the page loads it, scoped to the manager's team in SQL.
 */

/** Entries a grid day shows before "+N more" (the list below names everyone). */
export const ENTRIES_PER_DAY = 3;

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const STATUS_ICON: Partial<Record<LeaveStatus, LucideIcon>> = { approved: Check, pending: Clock };

const PART_SHORT: Record<DayPart, string | null> = { full: null, morning: 'AM', afternoon: 'PM' };
const PART_WORDS: Record<DayPart, string | null> = {
  full: null,
  morning: 'morning only',
  afternoon: 'afternoon only',
};

interface TeamCalendarProps {
  month: ISOMonth;
  /** Manila's today (lib/utils/dates.ts todayISO). */
  today: ISODate;
  /** Leave on any day of the grid (gridRange), including the next and previous month's days. */
  requests: readonly LeaveRequestView[];
  isLoading?: boolean;
  error?: string | null;
}

export function TeamCalendar({
  month,
  today,
  requests,
  isLoading = false,
  error = null,
}: TeamCalendarProps) {
  if (error) {
    return (
      <Alert variant="error" title="Couldn’t load the calendar">
        {error}
      </Alert>
    );
  }
  if (isLoading) {
    return (
      <div aria-busy="true" aria-label="Loading the calendar" className="flex flex-col gap-2">
        {Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-20 w-full" />
        ))}
      </div>
    );
  }
  const inMonth = requests.filter((request) => overlapsMonth(request, month));
  if (inMonth.length === 0) {
    return (
      <EmptyState
        icon={CalendarDays}
        title={`Nobody on your team is off in ${formatMonth(month)}`}
        description="Approved and pending leave of your direct reports shows here."
      />
    );
  }

  const weeks = buildMonth(month, today, requests);
  return (
    <>
      <Legend />
      <div className="hidden md:block">
        <MonthGrid month={month} weeks={weeks} />
        <h3 className="mt-8 mb-3 text-base font-semibold text-fg">Leave this month</h3>
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
          {inMonth.map((request) => (
            <li key={request.id} className="px-4 py-3">
              <EntryDetails
                request={request}
                dates={formatDateRange(request.startDate, request.endDate)}
              />
            </li>
          ))}
        </ul>
      </div>
      <DayList weeks={weeks} />
    </>
  );
}

function Legend() {
  return (
    <p className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-sm text-fg-muted">
      <span className="inline-flex items-center gap-1.5">
        <Check aria-hidden className="size-4 text-approved" /> Approved
      </span>
      <span className="inline-flex items-center gap-1.5">
        <Clock aria-hidden className="size-4 text-pending" /> Pending — awaiting your decision
      </span>
      <span>AM / PM: a half day</span>
    </p>
  );
}

function MonthGrid({ month, weeks }: { month: ISOMonth; weeks: ReturnType<typeof buildMonth> }) {
  return (
    <table className="w-full table-fixed border-separate border-spacing-0 overflow-hidden rounded-lg border border-border bg-surface">
      <caption className="sr-only">Team leave, {formatMonth(month)}</caption>
      <thead className="bg-surface-muted">
        <tr>
          {WEEKDAYS.map((day) => (
            <th
              key={day}
              scope="col"
              className="border-b border-border px-2 py-2 text-left text-xs font-semibold text-fg-muted"
            >
              <span aria-hidden>{day.slice(0, 3)}</span>
              <span className="sr-only">{day}</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map((week) => (
          <tr key={week[0]?.date}>
            {week.map((day) => (
              <td
                key={day.date}
                aria-current={day.isToday ? 'date' : undefined}
                className={cn(
                  'h-28 border-b border-l border-border p-1.5 align-top first:border-l-0',
                  !day.inMonth && 'bg-surface-muted',
                  day.isToday && 'bg-primary-subtle',
                )}
              >
                <p
                  className={cn(
                    'flex items-center gap-1.5 text-xs font-semibold',
                    day.inMonth ? 'text-fg' : 'text-fg-muted',
                  )}
                >
                  <span className="sr-only">{formatLongDate(day.date)}</span>
                  <span aria-hidden>{Number(day.date.slice(8))}</span>
                  {day.isToday ? <span className="text-primary">Today</span> : null}
                </p>
                {day.entries.length > 0 ? (
                  <ul className="mt-1 flex flex-col gap-1">
                    {day.entries.slice(0, ENTRIES_PER_DAY).map((entry) => (
                      <GridEntry key={entry.request.id} entry={entry} />
                    ))}
                    {day.entries.length > ENTRIES_PER_DAY ? (
                      <li className="px-1 text-xs text-fg-muted">
                        +{day.entries.length - ENTRIES_PER_DAY} more
                      </li>
                    ) : null}
                  </ul>
                ) : null}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function GridEntry({ entry }: { entry: CalendarEntry }) {
  const { request, part } = entry;
  const Icon = STATUS_ICON[request.status] ?? Check;
  const pending = request.status === 'pending';
  return (
    <li
      className={cn(
        'flex min-w-0 items-center gap-1 rounded-sm border px-1 py-0.5 text-xs',
        pending
          ? 'border-dashed border-pending bg-pending-subtle text-pending'
          : 'border-transparent bg-approved-subtle text-approved',
      )}
    >
      <Icon aria-hidden className="size-3 shrink-0" />
      <span className="truncate font-medium">{request.requester.name}</span>
      <span className="sr-only">
        {`, ${request.leaveType.name}, ${pending ? 'pending' : 'approved'}${
          PART_WORDS[part] ? `, ${PART_WORDS[part]}` : ''
        }`}
      </span>
      {PART_SHORT[part] ? (
        <span aria-hidden className="shrink-0">
          {PART_SHORT[part]}
        </span>
      ) : null}
    </li>
  );
}

/** Phones: only the days someone is off, each with everyone's full details. */
function DayList({ weeks }: { weeks: ReturnType<typeof buildMonth> }) {
  const days = weeks.flat().filter((day) => day.inMonth && day.entries.length > 0);
  return (
    <ol className="flex flex-col gap-4 md:hidden">
      {days.map((day) => (
        <li
          key={day.date}
          aria-current={day.isToday ? 'date' : undefined}
          className={cn(
            'rounded-lg border border-border bg-surface',
            day.isToday && 'border-primary',
          )}
        >
          <h3 className="flex items-center gap-2 border-b border-border px-4 py-2.5 text-sm font-semibold text-fg">
            {formatLongDate(day.date)}
            {day.isToday ? <span className="text-primary">Today</span> : null}
          </h3>
          <ul className="divide-y divide-border">
            {day.entries.map(({ request }) => (
              <li key={request.id} className="px-4 py-3">
                <EntryDetails
                  request={request}
                  dates={
                    request.startDate === request.endDate
                      ? null
                      : formatDateRange(request.startDate, request.endDate)
                  }
                  part={dayPart(request, day.date)}
                />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}

function EntryDetails({
  request,
  dates,
  part = 'full',
}: {
  request: LeaveRequestView;
  dates: string | null;
  part?: DayPart;
}) {
  const halfDays = [
    request.startHalfDay ? 'starts at midday' : null,
    request.endHalfDay ? 'ends at midday' : null,
  ].filter(Boolean);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <Avatar name={request.requester.name} size="sm" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-fg">{request.requester.name}</p>
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-fg-muted">
          <LeaveTypeTag name={request.leaveType.name} className="text-xs text-fg-muted" />
          {dates ? <span>{dates}</span> : null}
          {PART_WORDS[part] ? <span>{PART_WORDS[part]}</span> : null}
          {part === 'full' && halfDays.length > 0 ? <span>{halfDays.join(', ')}</span> : null}
        </p>
      </div>
      <StatusBadge status={request.status} />
      {request.status === 'pending' ? (
        <Link
          href="/approvals"
          aria-label={`Review ${request.requester.name}’s request`}
          className="inline-flex min-h-10 items-center text-sm font-medium text-primary hover:underline"
        >
          Review
        </Link>
      ) : null}
    </div>
  );
}
