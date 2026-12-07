import { type ISODate, type LeaveRequestView } from '@/lib/types/domain';
import { addDays, monthRange, weekOf, type ISOMonth } from '@/lib/utils/dates';

/**
 * A calendar month as weeks of days (TASK-035, TASK-039), Monday first. Pure: the page passes in
 * the requests (already scoped in SQL, for the whole grid — gridRange) and Manila's "today".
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
  /** Those days show their leave too (dimmed), so a blank cell always means nobody is off. */
  entries: CalendarEntry[];
}

export function dayPart(request: LeaveRequestView, date: ISODate): DayPart {
  if (date === request.startDate && request.startHalfDay) return 'afternoon';
  if (date === request.endDate && request.endHalfDay) return 'morning';
  return 'full';
}

/** Every day the month's grid shows: Monday before the 1st to Sunday after the last day. */
export function gridRange(month: ISOMonth): { from: ISODate; to: ISODate } {
  const { from, to } = monthRange(month);
  return { from: weekOf(from).from, to: weekOf(to).to };
}

/** Whether a request has any day inside the month (the lists below the grid show only those). */
export function overlapsMonth(request: LeaveRequestView, month: ISOMonth): boolean {
  const { from, to } = monthRange(month);
  return request.startDate <= to && request.endDate >= from;
}

export function buildMonth(
  month: ISOMonth,
  today: ISODate,
  requests: readonly LeaveRequestView[],
): CalendarDay[][] {
  const { from, to } = monthRange(month);
  const grid = gridRange(month);
  const weeks: CalendarDay[][] = [];
  let week: CalendarDay[] = [];
  for (let date = grid.from; date <= grid.to; date = addDays(date, 1)) {
    const inMonth = date >= from && date <= to;
    week.push({
      date,
      inMonth,
      isToday: date === today,
      entries: requests
        .filter((request) => request.startDate <= date && request.endDate >= date)
        .map((request) => ({ request, part: dayPart(request, date) })),
    });
    if (week.length === 7) {
      weeks.push(week);
      week = [];
    }
  }
  return weeks;
}
