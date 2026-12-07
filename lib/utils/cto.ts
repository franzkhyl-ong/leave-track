import { type ISODate } from '@/lib/types/domain';

/**
 * Which CTO credit pays for which CTO leave (TASK-045; the same rule checks spending in TASK-048).
 * One definition, so the balance page and the submit and approval checks can't disagree.
 *
 * Leave is taken in date order. Each leave's days come from credits that were earned before the
 * leave starts (worked on an earlier day) and are still valid on its last day (expires_on is the
 * last day a credit can be used), soonest-to-expire first. A credit that expires unused simply
 * stops counting; nothing is deleted. Pure: callers pass rows read for one person in SQL (rule 1).
 */

export interface CreditInput {
  id: string;
  days: number;
  workedOn: ISODate;
  expiresOn: ISODate;
}

export interface LeaveInput {
  id: string;
  startDate: ISODate;
  endDate: ISODate;
  days: number;
}

export interface Allocation {
  /** Days left in each credit, by credit id. */
  remaining: Map<string, number>;
  /** Days of each leave no valid credit could cover (0 when fully covered), by leave id. */
  uncovered: Map<string, number>;
}

/** Leave days are half-day steps; keep sums exact. */
const round = (value: number) => Math.round(value * 2) / 2;

export function allocateCto(credits: CreditInput[], leaves: LeaveInput[]): Allocation {
  const ordered = [...credits].sort(
    (a, b) =>
      a.expiresOn.localeCompare(b.expiresOn) ||
      a.workedOn.localeCompare(b.workedOn) ||
      a.id.localeCompare(b.id),
  );
  const remaining = new Map(ordered.map((credit) => [credit.id, credit.days]));
  const uncovered = new Map<string, number>();
  const byDate = [...leaves].sort(
    (a, b) => a.startDate.localeCompare(b.startDate) || a.id.localeCompare(b.id),
  );
  for (const leave of byDate) {
    let needed = leave.days;
    for (const credit of ordered) {
      if (needed <= 0) break;
      const left = remaining.get(credit.id) ?? 0;
      const valid = credit.workedOn < leave.startDate && credit.expiresOn >= leave.endDate;
      if (!valid || left <= 0) continue;
      const take = Math.min(left, needed);
      remaining.set(credit.id, round(left - take));
      needed = round(needed - take);
    }
    uncovered.set(leave.id, needed);
  }
  return { remaining, uncovered };
}
