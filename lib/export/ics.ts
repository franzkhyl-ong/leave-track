import { type LeaveRequestView } from '@/lib/types/domain';
import { addDays } from '@/lib/utils/dates';

/**
 * One approved request as an iCalendar file (RFC 5545, TASK-044), for "Add to calendar": a single
 * all-day event that Google, Outlook and Apple Calendar import. Calendar apps sync to third
 * parties, so it carries the dates, the type and — when it isn't yours — the person's name; never
 * the reason, an email or a decision note.
 */

const CRLF = '\r\n';

/** TEXT values escape backslash, semicolon, comma and newlines (RFC 5545 §3.3.11). */
export function icsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/**
 * Lines longer than 75 octets are folded: CRLF plus one space (§3.1). Cut by UTF-8 bytes, never
 * inside a character, so a name like "Peña" survives.
 */
export function foldLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = '';
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    // The first line holds 75 octets; continuations hold 74 after their leading space.
    if (bytes + size > (parts.length === 0 ? 75 : 74)) {
      parts.push(current);
      current = '';
      bytes = 0;
    }
    current += char;
    bytes += size;
  }
  parts.push(current);
  return parts.join(`${CRLF} `);
}

const basicDate = (date: string) => date.replace(/-/g, '');
const utcStamp = (moment: Date) =>
  moment
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');

/** "Vacation leave", or "Bea Mendoza: Vacation leave" in someone else's calendar. */
export function icsSummary(request: LeaveRequestView, viewerId: string): string {
  const what = `${request.leaveType.name} leave`;
  return request.requester.id === viewerId ? what : `${request.requester.name}: ${what}`;
}

/** One leave as a VEVENT: dates, type and — for someone else's — the name; nothing private. */
function eventLines(request: LeaveRequestView, viewerId: string, now: Date): string[] {
  const notes = [
    request.startHalfDay ? 'Starts at midday.' : null,
    request.endHalfDay ? 'Ends at midday.' : null,
    'Approved in LeaveTrack.',
  ].filter(Boolean);
  return [
    'BEGIN:VEVENT',
    // The same UID in every file, so a calendar app that re-imports updates instead of copying.
    `UID:${request.id}@leavetrack`,
    `DTSTAMP:${utcStamp(now)}`,
    `DTSTART;VALUE=DATE:${basicDate(request.startDate)}`,
    // All-day events end on the day AFTER the last day (DTEND is exclusive).
    `DTEND;VALUE=DATE:${basicDate(addDays(request.endDate, 1))}`,
    `SUMMARY:${icsText(icsSummary(request, viewerId))}`,
    `DESCRIPTION:${icsText(notes.join(' '))}`,
    'TRANSP:OPAQUE',
    'END:VEVENT',
  ];
}

function calendarText(events: string[][], prodId: string): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:-//LeaveTrack//${prodId}//EN`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...events.flat(),
    'END:VCALENDAR',
  ];
  return lines.map(foldLine).join(CRLF) + CRLF;
}

export function requestIcs(
  request: LeaveRequestView,
  { viewerId, now = new Date() }: { viewerId: string; now?: Date },
): string {
  return calendarText([eventLines(request, viewerId, now)], 'Leave request');
}

/**
 * Many approved leaves as one file (TASK-050): the Calendar page's "Add to calendar", one event
 * per leave exactly as `requestIcs` writes it. No leave → a valid calendar with no events.
 */
export function calendarIcs(
  requests: readonly LeaveRequestView[],
  { viewerId, now = new Date() }: { viewerId: string; now?: Date },
): string {
  return calendarText(
    requests.map((request) => eventLines(request, viewerId, now)),
    'Calendar',
  );
}

/** leavetrack-vacation-2026-12-21.ics — no names in a file name. */
export function icsFilename(request: LeaveRequestView): string {
  const type = request.leaveType.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `leavetrack-${type || 'leave'}-${request.startDate}.ics`;
}

/** leavetrack-my-leave.ics / leavetrack-team-leave.ics — no names in a file name (TASK-050). */
export function calendarFilename(view: 'mine' | 'team'): string {
  return view === 'team' ? 'leavetrack-team-leave.ics' : 'leavetrack-my-leave.ics';
}
