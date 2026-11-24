import { describe, expect, it } from 'vitest';
import { getBalanceSummaries, getTeamRequests } from '@/lib/mock';
import { USER_IDS } from '@/lib/mock/fixtures';
import { countWeekdays, formatDateRange } from '@/lib/utils/dates';
import { leaveRequestSchema } from '@/lib/validation/leave-request';

const valid = {
  leaveTypeId: 'vacation',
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
});

describe('countWeekdays', () => {
  it('counts inclusive weekdays and skips weekends', () => {
    expect(countWeekdays('2026-11-23', '2026-11-29')).toBe(5); // Mon–Sun
    expect(countWeekdays('2026-11-28', '2026-11-29')).toBe(0); // Sat–Sun
    expect(countWeekdays('2026-11-24', '2026-11-24')).toBe(1);
  });

  it('returns 0 for inverted ranges', () => {
    expect(countWeekdays('2026-11-30', '2026-11-23')).toBe(0);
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
