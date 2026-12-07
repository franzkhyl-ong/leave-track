import { describe, expect, it } from 'vitest';
import { LAST_ACCRUAL_AT, LEAVE_TYPE_IDS } from '@/lib/mock/fixtures';
import {
  countLeaveDays,
  formatDate,
  formatDateRange,
  formatDateTime,
  monthSoFar,
  todayISO,
} from '@/lib/utils/dates';
import { auditQuerySchema } from '@/lib/validation/audit';
import { leaveRequestSchema, MAX_REQUEST_DAYS } from '@/lib/validation/leave-request';

const valid = {
  leaveTypeId: LEAVE_TYPE_IDS.vacation,
  startDate: '2026-12-21',
  endDate: '2026-12-24',
  reason: 'Family holiday',
};

describe('leaveRequestSchema', () => {
  it('accepts a valid request', () => {
    expect(leaveRequestSchema.safeParse(valid).success).toBe(true);
  });

  it('rejects an end date before the start date on the endDate field (US-01 AC2)', () => {
    const result = leaveRequestSchema.safeParse({ ...valid, endDate: '2026-12-20' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['endDate']);
  });

  it('allows a single-day request', () => {
    expect(leaveRequestSchema.safeParse({ ...valid, endDate: valid.startDate }).success).toBe(true);
  });

  it('requires a reason', () => {
    expect(leaveRequestSchema.safeParse({ ...valid, reason: '   ' }).success).toBe(false);
  });

  it('defaults half days to false and requires a real leave type ID', () => {
    const result = leaveRequestSchema.parse(valid);
    expect(result).toMatchObject({ startHalfDay: false, endHalfDay: false });
    expect(leaveRequestSchema.safeParse({ ...valid, leaveTypeId: 'vacation' }).success).toBe(false);
  });

  it('allows dates in the past (filing a sick day after the fact)', () => {
    expect(
      leaveRequestSchema.safeParse({ ...valid, startDate: '2020-01-06', endDate: '2020-01-06' })
        .success,
    ).toBe(true);
  });

  it('accepts a morning or an afternoon, but not both, on a single day', () => {
    const day = { ...valid, endDate: valid.startDate };
    expect(leaveRequestSchema.safeParse({ ...day, startHalfDay: true }).success).toBe(true);
    expect(leaveRequestSchema.safeParse({ ...day, endHalfDay: true }).success).toBe(true);
    const both = leaveRequestSchema.safeParse({ ...day, startHalfDay: true, endHalfDay: true });
    expect(both.success).toBe(false);
    expect(both.error?.issues[0]?.path).toEqual(['startHalfDay']);
  });

  it('allows both half days on a multi-day range', () => {
    expect(
      leaveRequestSchema.safeParse({ ...valid, startHalfDay: true, endHalfDay: true }).success,
    ).toBe(true);
  });

  it(`caps a request at ${MAX_REQUEST_DAYS} calendar days`, () => {
    const ok = { ...valid, startDate: '2027-01-01', endDate: '2027-12-31' }; // 365 days
    expect(leaveRequestSchema.safeParse(ok).success).toBe(true);
    const tooLong = leaveRequestSchema.safeParse({ ...ok, endDate: '2028-01-01' });
    expect(tooLong.success).toBe(false);
    expect(tooLong.error?.issues[0]?.path).toEqual(['endDate']);
  });
});

describe('countLeaveDays', () => {
  it('counts inclusive calendar days, weekends included', () => {
    expect(countLeaveDays('2026-11-23', '2026-11-29')).toBe(7); // Mon–Sun
    expect(countLeaveDays('2026-11-28', '2026-11-29')).toBe(2); // Sat–Sun
    expect(countLeaveDays('2026-11-27', '2026-11-30')).toBe(4); // Fri–Mon
    expect(countLeaveDays('2026-11-24', '2026-11-24')).toBe(1);
  });

  it('subtracts half a day for each half day', () => {
    expect(countLeaveDays('2026-11-24', '2026-11-24', { endHalfDay: true })).toBe(0.5);
    expect(countLeaveDays('2026-11-24', '2026-11-24', { startHalfDay: true })).toBe(0.5);
    expect(countLeaveDays('2026-11-24', '2026-11-26', { startHalfDay: true })).toBe(2.5);
    expect(
      countLeaveDays('2026-11-24', '2026-11-26', { startHalfDay: true, endHalfDay: true }),
    ).toBe(2);
  });

  it('crosses daylight-saving and month boundaries exactly', () => {
    expect(countLeaveDays('2026-03-28', '2026-03-30')).toBe(3);
    expect(countLeaveDays('2026-12-31', '2027-01-01')).toBe(2);
  });

  it('returns 0 for inverted or invalid ranges', () => {
    expect(countLeaveDays('2026-11-30', '2026-11-23')).toBe(0);
    expect(countLeaveDays('not-a-date', '2026-11-23')).toBe(0);
  });
});

describe('formatDateRange', () => {
  it('collapses same-day ranges and shares the year', () => {
    expect(formatDateRange('2026-12-01', '2026-12-01')).toBe('1 Dec 2026');
    expect(formatDateRange('2026-12-21', '2026-12-24')).toBe('21 Dec – 24 Dec 2026');
  });
});

describe('Philippine time (TASK-038)', () => {
  it('shows a moment in Manila, labelled PHT (AC1)', () => {
    expect(formatDateTime('2026-11-25T23:30:00Z')).toBe('26 Nov 2026, 07:30 PHT');
    expect(formatDateTime('2026-11-25T15:59:00Z')).toBe('25 Nov 2026, 23:59 PHT');
  });

  it('gives a moment its Manila day — 23:30 UTC on the 25th is the 26th there', () => {
    expect(formatDate('2026-11-25T23:30:00Z')).toBe('26 Nov 2026');
    expect(formatDate('2026-11-25T15:59:59Z')).toBe('25 Nov 2026');
  });

  it('opens "Decided this month" on Manila’s month, even while UTC is still in the last one (AC3)', () => {
    // 00:30 on 1 Dec in Manila is 16:30 on 30 Nov in UTC.
    expect(monthSoFar(todayISO(new Date('2026-11-30T16:30:00Z')))).toEqual({
      from: '2026-12-01',
      to: '2026-12-01',
    });
    expect(monthSoFar(todayISO(new Date('2026-11-30T15:30:00Z')))).toEqual({
      from: '2026-11-01',
      to: '2026-11-30',
    });
  });

  it('never shifts a calendar date: leave dates and the accrual "as of" day (AC4)', () => {
    expect(formatDate('2026-11-25')).toBe('25 Nov 2026');
    expect(formatDateRange('2026-12-31', '2027-01-01')).toBe('31 Dec 2026 – 1 Jan 2027');
    // The seeded accrual ran at 02:00 UTC on the 1st — 10:00 on the 1st in Manila: the same day.
    expect(formatDate(LAST_ACCRUAL_AT)).toBe('1 Nov 2026');
  });
});

describe('dates Postgres can store (year 0001 onwards)', () => {
  it('rejects year 0000 in a leave request on the right field', () => {
    const start = leaveRequestSchema.safeParse({ ...valid, startDate: '0000-12-30' });
    expect(start.success).toBe(false);
    expect(start.error?.issues[0]).toMatchObject({
      path: ['startDate'],
      message: 'Enter a start date',
    });
    const end = leaveRequestSchema.safeParse({ ...valid, endDate: '0000-12-31' });
    expect(end.error?.issues[0]?.path).toEqual(['endDate']);
  });

  it('rejects year 0000 in the audit filters, and accepts 0001-01-01', () => {
    expect(auditQuerySchema.safeParse({ from: '0000-01-01' }).success).toBe(false);
    expect(auditQuerySchema.safeParse({ to: '0000-12-31' }).success).toBe(false);
    expect(auditQuerySchema.safeParse({ from: '0001-01-01', to: '9999-12-31' }).success).toBe(true);
  });
});
