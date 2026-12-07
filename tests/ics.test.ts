import { describe, expect, it } from 'vitest';
import { foldLine, icsFilename, icsText, requestIcs } from '@/lib/export/ics';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type LeaveRequestView } from '@/lib/types/domain';

/** TASK-044 AC1 — one approved request as an iCalendar file (RFC 5545). */

const request = (fields: Partial<LeaveRequestView> = {}): LeaveRequestView => ({
  id: '00000000-0000-4000-8000-000000000401',
  userId: USER_IDS.maya,
  leaveTypeId: LEAVE_TYPE_IDS.vacation,
  startDate: '2026-12-21',
  endDate: '2026-12-31',
  startHalfDay: false,
  endHalfDay: false,
  reason: 'Secret family plans; do not share',
  status: 'approved',
  decidedBy: USER_IDS.daniel,
  decidedAt: '2026-11-19T02:00:00Z',
  decisionReason: 'Enjoy, see you next year',
  cancelledAt: null,
  isDeleted: false,
  createdAt: '2026-11-18T09:12:00Z',
  requester: { id: USER_IDS.maya, name: 'Maya Santos', email: 'maya@example.com' },
  leaveType: { id: LEAVE_TYPE_IDS.vacation, name: 'Vacation', tracksBalance: true },
  days: 11,
  decider: { id: USER_IDS.daniel, name: 'Daniel Okafor' },
  ...fields,
});
const NOW = new Date('2026-12-07T13:05:09.123Z');

describe('requestIcs', () => {
  const file = requestIcs(request(), { viewerId: USER_IDS.maya, now: NOW });
  const lines = file.split('\r\n');

  it('is one all-day event, CRLF throughout, ending the day after the last day', () => {
    expect(file.endsWith('\r\n')).toBe(true);
    expect(file.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    expect(lines).toContain('VERSION:2.0');
    expect(lines).toContain('BEGIN:VEVENT');
    expect(lines).toContain('UID:00000000-0000-4000-8000-000000000401@leavetrack');
    expect(lines).toContain('DTSTAMP:20261207T130509Z');
    expect(lines).toContain('DTSTART;VALUE=DATE:20261221');
    // The last day is 31 Dec: DTEND is exclusive, so 1 Jan, across the year end.
    expect(lines).toContain('DTEND;VALUE=DATE:20270101');
    expect(lines.filter((line) => line === 'BEGIN:VEVENT')).toHaveLength(1);
    expect(lines.at(-2)).toBe('END:VCALENDAR');
  });

  it('your own is "Vacation leave"; someone else’s names them', () => {
    expect(lines).toContain('SUMMARY:Vacation leave');
    const theirs = requestIcs(request(), { viewerId: USER_IDS.daniel, now: NOW });
    expect(theirs).toContain('SUMMARY:Maya Santos: Vacation leave');
  });

  it('never carries the reason, an email or the decision note', () => {
    for (const viewer of [USER_IDS.maya, USER_IDS.daniel]) {
      const text = requestIcs(request(), { viewerId: viewer, now: NOW });
      expect(text).not.toMatch(/Secret|family plans|@example\.com|Enjoy|next year/);
    }
  });

  it('says half days in words', () => {
    const half = requestIcs(request({ startHalfDay: true, endHalfDay: true }), {
      viewerId: USER_IDS.maya,
      now: NOW,
    });
    expect(half).toContain('DESCRIPTION:Starts at midday. Ends at midday. Approved in LeaveTrack.');
  });
});

describe('icsText and foldLine', () => {
  it('escapes backslash, semicolon, comma and newlines', () => {
    // Raw strings, so the expectation can't share the code's escaping mistakes (code review).
    expect(icsText('a\\b;c,d\ne')).toBe(String.raw`a\\b\;c\,d\n` + 'e');
    expect(icsText('Smith; Jr, Sr')).toBe(String.raw`Smith\; Jr\, Sr`);
  });

  it('folds at 75 octets without splitting a multi-byte character', () => {
    const line = `SUMMARY:${'Peña '.repeat(30)}`;
    const folded = foldLine(line).split('\r\n');
    const encoder = new TextEncoder();
    expect(folded.length).toBeGreaterThan(1);
    for (const [index, part] of folded.entries()) {
      expect(encoder.encode(part).length).toBeLessThanOrEqual(75);
      if (index > 0) expect(part.startsWith(' ')).toBe(true);
    }
    expect(folded.map((part, index) => (index > 0 ? part.slice(1) : part)).join('')).toBe(line);
  });

  it('leaves a short line alone', () => {
    expect(foldLine('VERSION:2.0')).toBe('VERSION:2.0');
  });
});

describe('icsFilename', () => {
  it('names the type and start, never a person', () => {
    expect(icsFilename(request())).toBe('leavetrack-vacation-2026-12-21.ics');
    expect(
      icsFilename(request({ leaveType: { id: 'x', name: 'Sick / Medical', tracksBalance: true } })),
    ).toBe('leavetrack-sick-medical-2026-12-21.ics');
  });
});
