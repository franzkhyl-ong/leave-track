import { type ISODate, type ISODateTime } from '@/lib/types/domain';

/**
 * Date helpers. All calendar dates are handled in UTC so server and client
 * render identical strings (no hydration drift across time zones).
 */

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

const dateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'UTC',
});

export function formatDate(value: ISODate | ISODateTime): string {
  return dateFormatter.format(value.length === 10 ? parseISODate(value) : new Date(value));
}

export function formatDateTime(value: ISODateTime): string {
  return `${dateTimeFormatter.format(new Date(value))} UTC`;
}

export function formatDateRange(start: ISODate, end: ISODate): string {
  if (start === end) return formatDate(start);
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const startLabel = sameYear ? shortDateFormatter.format(parseISODate(start)) : formatDate(start);
  return `${startLabel} – ${formatDate(end)}`;
}

/**
 * Inclusive count of Mon–Fri days in a range. Day 0 approximation for display:
 * public holidays are out of scope (BRD); TASK-011 confirms the counting rule.
 */
export function countWeekdays(start: ISODate, end: ISODate): number {
  const startDate = parseISODate(start);
  const endDate = parseISODate(end);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate < startDate) {
    return 0;
  }
  let count = 0;
  for (let time = startDate.getTime(); time <= endDate.getTime(); time += DAY_MS) {
    const weekday = new Date(time).getUTCDay();
    if (weekday !== 0 && weekday !== 6) count += 1;
  }
  return count;
}

/** True when the [start, end] range overlaps [from, to]. */
export function rangesOverlap(start: ISODate, end: ISODate, from: ISODate, to: ISODate): boolean {
  return start <= to && end >= from;
}
