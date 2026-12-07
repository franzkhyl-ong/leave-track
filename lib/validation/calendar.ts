import { z } from 'zod';
import { type ISODate, type Role } from '@/lib/types/domain';
import { addMonths, formatMonth, type ISOMonth } from '@/lib/utils/dates';

/**
 * The calendar's month (TASK-035 AC3, TASK-039), from `?month=YYYY-MM`. Anyone moves a year either
 * way from the current month (Manila's); anything else shows the current month with a notice —
 * a bad link never breaks the page.
 */

export const CALENDAR_RANGE_MONTHS = 12;

const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

export interface CalendarMonth {
  month: ISOMonth;
  current: ISOMonth;
  /** The month before, or null at the start of the range. */
  previous: ISOMonth | null;
  /** The month after, or null at the end of the range. */
  next: ISOMonth | null;
  /** Why the asked-for month isn't shown. */
  notice?: string;
}

export function resolveCalendarMonth(value: string | undefined, today: ISODate): CalendarMonth {
  const current = today.slice(0, 7);
  const earliest = addMonths(current, -CALENDAR_RANGE_MONTHS);
  const latest = addMonths(current, CALENDAR_RANGE_MONTHS);

  let month = current;
  let notice: string | undefined;
  if (value !== undefined) {
    const parsed = monthSchema.safeParse(value);
    // YYYY-MM strings compare in calendar order.
    if (parsed.success && parsed.data >= earliest && parsed.data <= latest) {
      month = parsed.data;
    } else {
      notice = parsed.success
        ? `The calendar goes back and forward ${CALENDAR_RANGE_MONTHS} months — showing ${formatMonth(current)}.`
        : `That month isn’t valid — showing ${formatMonth(current)}.`;
    }
  }

  return {
    month,
    current,
    previous: month > earliest ? addMonths(month, -1) : null,
    next: month < latest ? addMonths(month, 1) : null,
    notice,
  };
}

/**
 * Whose leave the calendar shows: your own, or the second view — a manager's team (TASK-039) or,
 * for an HR admin, the people they review (TASK-040). The URL says `team` for both; the page
 * turns it into the component's 'team' or 'review' by role.
 */
export const CALENDAR_VIEWS = ['mine', 'team'] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number];

/**
 * `?view=team` only for a manager (their direct reports) or an HR admin (the people they review:
 * everyone with no manager, TASK-040); anything else — missing, unknown, or an employee asking —
 * is your own calendar. Never an error, and never a wider scope than your role allows.
 */
export function resolveCalendarView(value: string | undefined, role: Role): CalendarView {
  return value === 'team' && (role === 'manager' || role === 'hr_admin') ? 'team' : 'mine';
}
