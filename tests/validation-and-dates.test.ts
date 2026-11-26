import { describe, expect, it } from 'vitest';
import { getBalanceSummaries, getTeamRequests } from '@/lib/mock';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { countLeaveDays, formatDateRange } from '@/lib/utils/dates';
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

describe('mock selectors mirror scope rules', () => {
  it('shows a manager only their own direct reports (US-04 AC1)', () => {
    const queue = getTeamRequests(USER_IDS.daniel, 'pending');
    const requesters = new Set(queue.map((request) => request.requester.id));
    expect(requesters.has(USER_IDS.noah)).toBe(false);
    expect(queue.every((request) => request.status === 'pending')).toBe(true);
  });

  it('never includes soft-deleted requests in pending totals', () => {
    const liam = getBalanceSummaries(USER_IDS.liam);
    const vacation = liam.find((summary) => summary.leaveType.name === 'Vacation');
    expect(vacation?.pending).toBe(3); // the soft-deleted 5-day request is excluded
  });

  it('reports Unpaid as untracked (US-08 AC2)', () => {
    const unpaid = getBalanceSummaries(USER_IDS.maya).find((s) => s.leaveType.name === 'Unpaid');
    expect(unpaid?.confirmed).toBeNull();
  });
});
