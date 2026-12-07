import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { countdown, NextLeave } from '@/components/leave/next-leave';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type NextLeave as Next } from '@/lib/types/domain';

/** TASK-044 AC3 — the countdown's words; the days come from the server (tests/db/next-leave). */

const ID = '00000000-0000-4000-8000-000000000401';
const next = (startsInDays: number, endsInDays: number): Next => ({
  startsInDays,
  endsInDays,
  request: {
    id: ID,
    userId: USER_IDS.maya,
    leaveTypeId: LEAVE_TYPE_IDS.vacation,
    startDate: '2026-12-21',
    endDate: '2026-12-24',
    startHalfDay: false,
    endHalfDay: false,
    reason: 'Family holiday',
    status: 'approved',
    decidedBy: USER_IDS.daniel,
    decidedAt: '2026-11-19T02:00:00Z',
    decisionReason: null,
    cancelledAt: null,
    isDeleted: false,
    createdAt: '2026-11-18T09:12:00Z',
    requester: { id: USER_IDS.maya, name: 'Maya Santos', email: 'maya@example.com' },
    leaveType: { id: LEAVE_TYPE_IDS.vacation, name: 'Vacation', tracksBalance: true },
    days: 4,
    decider: { id: USER_IDS.daniel, name: 'Daniel Okafor' },
  },
});

describe('countdown', () => {
  it.each([
    [14, 17, 'in 14 days'],
    [2, 5, 'in 2 days'],
    [1, 4, 'tomorrow'],
    [0, 3, 'back on 25 Dec 2026'],
    [-3, 0, 'back on 25 Dec 2026'],
  ])('starts in %i → "%s"', (starts, ends, words) => {
    expect(countdown(next(starts, ends))).toBe(words);
  });
});

describe('NextLeave', () => {
  it('before: "Your next leave", what and when, and opens the request', () => {
    render(<NextLeave next={next(14, 17)} />);
    const link = screen.getByRole('link');
    expect(link).toHaveAttribute('href', `/requests/${ID}`);
    expect(link).toHaveTextContent('Your next leaveVacation · 21 Dec – 24 Dec 2026in 14 days');
  });

  it('during: "You’re on leave today" and when you’re back', () => {
    render(<NextLeave next={next(-1, 2)} />);
    expect(screen.getByRole('link')).toHaveTextContent(
      /You’re on leave today.*back on 25 Dec 2026/,
    );
  });

  it('none booked: says so, with a way to request', () => {
    render(<NextLeave next={null} />);
    expect(screen.getByText('No approved leave coming up.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Request leave' })).toHaveAttribute(
      'href',
      '/requests/new',
    );
  });

  it('a failed load shows the error, not an empty state', () => {
    render(<NextLeave next={null} error="We couldn’t load your next leave." />);
    expect(screen.getByRole('alert')).toHaveTextContent('We couldn’t load your next leave.');
    expect(screen.queryByText(/No approved leave/)).not.toBeInTheDocument();
  });
});
