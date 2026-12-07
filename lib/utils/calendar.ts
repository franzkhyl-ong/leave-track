import { type ISODate, type LeaveRequestView } from '@/lib/types/domain';
import { addDays, monthRange, weekOf, type ISOMonth } from '@/lib/utils/dates';

/**
 * The team calendar's month as weeks of days (TASK-035), Monday first. Pure: the page passes in
 * the requests (already scoped in SQL) and Manila's "today".
 */

/** How much of a day the leave takes: a half day starts or ends at midday. */
export type DayPart = 'full' | 'morning' | 'afternoon';

export interface CalendarEntry {
  request: LeaveRequestView;
  part: DayPart;
}

export interface CalendarDay {
  date: ISODate;
  /** False for the days of the previous/next month that fill the first and last week. */
  inMonth: boolean;
  isToday: boolean;
  /** Empty outside the month: only the month's leave is loaded. */
  entries: CalendarEntry[];
}

export function dayPart(request: LeaveRequestView, date: ISODate): DayPart {
  if (date === request.startDate && request.startHalfDay) return 'afternoon';
  if (date === request.endDate && request.endHalfDay) return 'morning';
  return 'full';
}

export function buildMonth(
  month: ISOMonth,
  today: ISODate,
  requests: readonly LeaveRequestView[],
): CalendarDay[][] {
  const { from, to } = monthRange(month);
  const last = weekOf(to).to;
  const weeks: CalendarDay[][] = [];
  let week: CalendarDay[] = [];
  for (let date = weekOf(from).from; date <= last; date = addDays(date, 1)) {
    const inMonth = date >= from && date <= to;
    week.push({
      date,
      inMonth,
      isToday: date === today,
      entries: inMonth
        ? requests
            .filter((request) => request.startDate <= date && request.endDate >= date)
            .map((request) => ({ request, part: dayPart(request, date) }))
        : [],
    });
    if (week.length === 7) {
      weeks.push(week);
      week = [];
    }
  }
  return weeks;
}
