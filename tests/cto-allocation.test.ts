import { describe, expect, it } from 'vitest';
import { allocateCto, type CreditInput, type LeaveInput } from '@/lib/utils/cto';

/** TASK-045 — which credit pays for which CTO leave: the one rule display and spending share. */

const credit = (id: string, days: number, workedOn: string, expiresOn: string): CreditInput => ({
  id,
  days,
  workedOn,
  expiresOn,
});
const leave = (id: string, startDate: string, days: number, endDate = startDate): LeaveInput => ({
  id,
  startDate,
  endDate,
  days,
});

describe('allocateCto', () => {
  it('takes from the credit that expires first', () => {
    const { remaining, uncovered } = allocateCto(
      [
        credit('late', 1, '2027-01-10', '2027-04-10'),
        credit('soon', 1, '2026-12-01', '2027-03-01'),
      ],
      [leave('a', '2027-02-01', 0.5)],
    );
    expect(Object.fromEntries(remaining)).toEqual({ soon: 0.5, late: 1 });
    expect(uncovered.get('a')).toBe(0);
  });

  it('skips a credit that has expired by the leave’s last day', () => {
    const { remaining } = allocateCto(
      [
        credit('old', 0.5, '2026-09-20', '2026-12-20'),
        credit('new', 1, '2026-11-30', '2027-02-28'),
      ],
      [leave('jan', '2027-01-10', 0.5)],
    );
    expect(Object.fromEntries(remaining)).toEqual({ old: 0.5, new: 0.5 });
  });

  it('a credit must be valid for the whole leave, not just its first day', () => {
    const { uncovered } = allocateCto(
      [credit('c', 2, '2026-12-01', '2027-03-01')],
      [leave('span', '2027-02-28', 2, '2027-03-02')],
    );
    expect(uncovered.get('span')).toBe(2);
  });

  it('only credits earned before the leave starts can pay for it', () => {
    const { uncovered } = allocateCto(
      [credit('c', 1, '2027-02-01', '2027-05-01')],
      [leave('same-day', '2027-02-01', 1), leave('next-day', '2027-02-02', 1)],
    );
    expect(uncovered.get('same-day')).toBe(1);
    expect(uncovered.get('next-day')).toBe(0);
  });

  it('leave is matched in date order, across credits, and reports what nothing covers', () => {
    const { remaining, uncovered } = allocateCto(
      [credit('x', 0.5, '2027-01-02', '2027-04-02'), credit('y', 1, '2027-01-05', '2027-04-05')],
      [leave('second', '2027-02-10', 1), leave('first', '2027-02-01', 1)],
    );
    expect(uncovered.get('first')).toBe(0);
    expect(uncovered.get('second')).toBe(0.5);
    expect(Object.fromEntries(remaining)).toEqual({ x: 0, y: 0 });
  });
});
