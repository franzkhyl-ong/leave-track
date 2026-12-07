import { type ISODate, type ISODateTime } from '@/lib/types/domain';

/**
 * Date helpers. The staff are in the Philippines, so what people see is Philippine time
 * (TASK-035, TASK-038): "today", the day a moment falls on, and clock times (labelled PHT).
 * - Calendar dates (ISODate: leave dates, accrual periods) have no clock time: they are shown as
 *   they are, through UTC, so they never shift.
 * - Moments (ISODateTime) are stored in UTC and shown in APP_TIME_ZONE.
 * - Storage, page cursors, cron schedules and the accrual period stay UTC.
 * A fixed IANA zone renders the same string on the server and in the browser (no hydration drift).
 */

/** The staff's time zone: UTC+8 all year (the Philippines has no daylight saving). */
export const APP_TIME_ZONE = 'Asia/Manila';

/** Said after every clock time, so nobody has to guess the zone. */
export const TIME_ZONE_LABEL = 'PHT';

/** A calendar month, `YYYY-MM`. */
export type ISOMonth = string;

const DAY_MS = 24 * 60 * 60 * 1000;

function parseISODate(value: ISODate): Date {
  return new Date(`${value}T00:00:00Z`);
}

const dateFormatter = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

const shortDateFormatter = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/** The day a moment falls on in Manila. */
const momentDateFormatter = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: APP_TIME_ZONE,
});

const dateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: APP_TIME_ZONE,
});

/** "25 Nov 2026". A calendar date as it is; a moment as its day in Manila. */
export function formatDate(value: ISODate | ISODateTime): string {
  return value.length === 10
    ? dateFormatter.format(parseISODate(value))
    : momentDateFormatter.format(new Date(value));
}

/** "26 Nov 2026, 07:30 PHT" — a moment in Philippine time. */
export function formatDateTime(value: ISODateTime): string {
  return `${dateTimeFormatter.format(new Date(value))} ${TIME_ZONE_LABEL}`;
}

export function formatDateRange(start: ISODate, end: ISODate): string {
  if (start === end) return formatDate(start);
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const startLabel = sameYear ? shortDateFormatter.format(parseISODate(start)) : formatDate(start);
  return `${startLabel} – ${formatDate(end)}`;
}

export interface HalfDays {
  /** Leave starts at midday on the start date (afternoon only). */
  startHalfDay?: boolean;
  /** Leave ends at midday on the end date (morning only). */
  endHalfDay?: boolean;
}

/**
 * Days a request costs: inclusive CALENDAR days (weekends count — shift workers),
 * minus 0.5 for each half day. Mirrors the generated `leave_requests.days`
 * column (migration 20261125000000). Returns 0 for an invalid or reversed range.
 */
export function countLeaveDays(
  start: ISODate,
  end: ISODate,
  { startHalfDay = false, endHalfDay = false }: HalfDays = {},
): number {
  const startDate = parseISODate(start);
  const endDate = parseISODate(end);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate < startDate) {
    return 0;
  }
  const calendarDays = Math.round((endDate.getTime() - startDate.getTime()) / DAY_MS) + 1;
  return Math.max(calendarDays - (startHalfDay ? 0.5 : 0) - (endHalfDay ? 0.5 : 0), 0);
}

const todayParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: APP_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Today's date in Manila, e.g. 23:30 UTC on the 6th is the 7th there. */
export function todayISO(now: Date = new Date()): ISODate {
  const parts = todayParts.formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function addDays(date: ISODate, days: number): ISODate {
  const next = parseISODate(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

/** The month so far: its 1st to `today` (HR's "Decided this month" link, TASK-038). */
export function monthSoFar(today: ISODate): { from: ISODate; to: ISODate } {
  return { from: `${today.slice(0, 8)}01`, to: today };
}

/** Monday–Sunday of the week containing `date`. */
export function weekOf(date: ISODate): { from: ISODate; to: ISODate } {
  const daysSinceMonday = (parseISODate(date).getUTCDay() + 6) % 7;
  const from = addDays(date, -daysSinceMonday);
  return { from, to: addDays(from, 6) };
}

export function addMonths(month: ISOMonth, count: number): ISOMonth {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + count);
  return date.toISOString().slice(0, 7);
}

/** First and last day of a month. */
export function monthRange(month: ISOMonth): { from: ISODate; to: ISODate } {
  return { from: `${month}-01`, to: addDays(`${addMonths(month, 1)}-01`, -1) };
}

const monthFormatter = new Intl.DateTimeFormat('en-GB', {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

/** "December 2026". */
export function formatMonth(month: ISOMonth): string {
  return monthFormatter.format(parseISODate(`${month}-01`));
}

const weekdayFormatter = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  timeZone: 'UTC',
});

/** "Monday 7 December". */
export function formatLongDate(date: ISODate): string {
  return weekdayFormatter.format(parseISODate(date));
}

const isoParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: APP_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZoneName: 'longOffset',
});

/**
 * A moment as ISO 8601 in Philippine time with its offset, "2026-11-26T07:30:00+08:00": sorts as
 * text, and spreadsheets read it as a date-time (the CSV export, TASK-037).
 */
export function formatISOInAppZone(value: ISODateTime): string {
  const parts = isoParts.formatToParts(new Date(value));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const offset = part('timeZoneName').replace('GMT', '') || '+00:00';
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}:${part('second')}${offset}`;
}
