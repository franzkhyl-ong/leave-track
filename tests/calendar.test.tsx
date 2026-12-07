import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ENTRIES_PER_DAY, LeaveCalendar } from '@/components/leave/leave-calendar';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type LeaveRequestView } from '@/lib/types/domain';
import { buildMonth, dayPart, gridRange } from '@/lib/utils/calendar';
import { addMonths, monthRange, todayISO, weekOf } from '@/lib/utils/dates';
import { resolveCalendarMonth, resolveCalendarView } from '@/lib/validation/calendar';

/** TASK-035 — the team calendar's dates, month, layout and states (the query is tests/db). */

let nextId = 1;
const leave = (fields: Partial<LeaveRequestView> = {}): LeaveRequestView => ({
  id: `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`,
  userId: USER_IDS.maya,
  leaveTypeId: LEAVE_TYPE_IDS.vacation,
  startDate: '2026-12-21',
  endDate: '2026-12-24',
  startHalfDay: false,
  endHalfDay: false,
  reason: 'Family holiday',
  status: 'approved',
  decidedBy: USER_IDS.daniel,
  decidedAt: '2026-11-20T01:00:00Z',
  decisionReason: null,
  cancelledAt: null,
  isDeleted: false,
  createdAt: '2026-11-18T09:12:00Z',
  requester: { id: USER_IDS.maya, name: 'Maya Santos', email: 'maya@example.com' },
  leaveType: { id: LEAVE_TYPE_IDS.vacation, name: 'Vacation', tracksBalance: true },
  days: 4,
  decider: { id: USER_IDS.daniel, name: 'Daniel Okafor' },
  ...fields,
});

describe('Manila dates (lib/utils/dates.ts)', () => {
  it('takes "today" from Manila, 8 hours ahead of UTC', () => {
    expect(todayISO(new Date('2026-12-06T15:59:59Z'))).toBe('2026-12-06');
    expect(todayISO(new Date('2026-12-06T16:00:00Z'))).toBe('2026-12-07'); // midnight in Manila
    expect(todayISO(new Date('2026-12-31T16:30:00Z'))).toBe('2027-01-01');
  });

  it('weeks run Monday to Sunday', () => {
    expect(weekOf('2026-12-06')).toEqual({ from: '2026-11-30', to: '2026-12-06' }); // a Sunday
    expect(weekOf('2026-12-07')).toEqual({ from: '2026-12-07', to: '2026-12-13' }); // a Monday
  });

  it('moves through months and knows their length', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(monthRange('2028-02')).toEqual({ from: '2028-02-01', to: '2028-02-29' });
    expect(monthRange('2026-12')).toEqual({ from: '2026-12-01', to: '2026-12-31' });
  });
});

describe('resolveCalendarMonth (AC3)', () => {
  const today = '2026-12-07';

  it('shows the current month with no month asked for', () => {
    expect(resolveCalendarMonth(undefined, today)).toEqual({
      month: '2026-12',
      current: '2026-12',
      previous: '2026-11',
      next: '2027-01',
      notice: undefined,
    });
  });

  it('shows an asked-for month within a year either way, and stops at the ends', () => {
    expect(resolveCalendarMonth('2025-12', today)).toMatchObject({
      month: '2025-12',
      previous: null,
      next: '2026-01',
    });
    expect(resolveCalendarMonth('2027-12', today)).toMatchObject({ month: '2027-12', next: null });
  });

  it.each(['2025-11', '2028-01'])('refuses %s, 13 months away, with a notice', (asked) => {
    const view = resolveCalendarMonth(asked, today);
    expect(view.month).toBe('2026-12');
    expect(view.notice).toMatch(/12 months — showing December 2026/);
  });

  it.each(['', 'december', '2026-13', '2026-1', '2026-12-01', "2026-12'; drop table", '0000-00'])(
    'treats %j as the current month, saying so',
    (asked) => {
      const view = resolveCalendarMonth(asked, today);
      expect(view.month).toBe('2026-12');
      expect(view.notice).toBeDefined();
    },
  );
});

describe('buildMonth (AC4)', () => {
  it('lays out whole weeks, Monday first, marking the month and today', () => {
    const weeks = buildMonth('2026-12', '2026-12-07', []);
    expect(weeks).toHaveLength(5);
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(weeks[0]?.[0]).toMatchObject({ date: '2026-11-30', inMonth: false });
    expect(weeks[4]?.[6]).toMatchObject({ date: '2027-01-03', inMonth: false });
    expect(
      weeks
        .flat()
        .filter((day) => day.isToday)
        .map((day) => day.date),
    ).toEqual(['2026-12-07']);
  });

  it('loads and shows the whole grid, so a blank day always means nobody is off (code review)', () => {
    expect(gridRange('2026-12')).toEqual({ from: '2026-11-30', to: '2027-01-03' });
    const crossing = leave({ startDate: '2026-11-28', endDate: '2026-12-02' });
    const newYear = leave({ startDate: '2027-01-02', endDate: '2027-01-03' });
    const days = buildMonth('2026-12', '2026-12-07', [crossing, newYear]).flat();
    const withLeave = days.filter((day) => day.entries.length > 0).map((day) => day.date);
    expect(withLeave).toEqual([
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2027-01-02',
      '2027-01-03',
    ]);
  });

  it('marks the half days: afternoon on the first day, morning on the last', () => {
    const request = leave({
      startDate: '2026-12-21',
      endDate: '2026-12-23',
      startHalfDay: true,
      endHalfDay: true,
    });
    expect(dayPart(request, '2026-12-21')).toBe('afternoon');
    expect(dayPart(request, '2026-12-22')).toBe('full');
    expect(dayPart(request, '2026-12-23')).toBe('morning');
  });
});

describe('LeaveCalendar', () => {
  const props = { view: 'team', month: '2026-12', today: '2026-12-07' } as const;

  it('shows an error, never an empty month, when the leave failed to load (AC6)', () => {
    render(<LeaveCalendar {...props} requests={[]} error="We couldn’t load your team’s leave." />);
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load the calendar');
    expect(screen.queryByText(/Nobody on your team/)).not.toBeInTheDocument();
  });

  it('has loading and empty states (AC6)', () => {
    const { unmount } = render(<LeaveCalendar {...props} requests={[]} isLoading />);
    expect(screen.getByLabelText('Loading the calendar')).toHaveAttribute('aria-busy', 'true');
    unmount();
    render(<LeaveCalendar {...props} requests={[]} />);
    expect(
      screen.getByRole('heading', { name: 'Nobody on your team is off in December 2026' }),
    ).toBeInTheDocument();
  });

  it('names each person’s status in words and an icon, never colour alone (AC4)', () => {
    const maya = leave({ startDate: '2026-12-07', endDate: '2026-12-07' });
    render(
      <LeaveCalendar
        {...props}
        requests={[
          maya,
          leave({
            startDate: '2026-12-07',
            endDate: '2026-12-08',
            status: 'pending',
            decidedBy: null,
            decidedAt: null,
            decider: null,
            requester: { id: USER_IDS.liam, name: 'Liam Chen', email: 'liam@example.com' },
            leaveType: { id: LEAVE_TYPE_IDS.sick, name: 'Sick', tracksBalance: true },
          }),
        ]}
      />,
    );
    const grid = screen.getByRole('table', { name: 'Team leave, December 2026' });
    const today = within(grid).getByText('Today').closest('td')!;
    expect(today).toHaveAttribute('aria-current', 'date');
    expect(today).toHaveTextContent('Maya Santos, Vacation, approved');
    expect(today).toHaveTextContent('Liam Chen, Sick, pending');
    // The legend says what each icon means, in words.
    expect(screen.getByText(/Pending — awaiting a decision/)).toBeInTheDocument();
    // Pending leave links to the approval queue (decision 5a).
    expect(screen.getAllByRole('link', { name: 'Review Liam Chen’s request' })[0]).toHaveAttribute(
      'href',
      '/approvals',
    );
    // Every entry opens its request (TASK-041): the grid entry, and the full-size list entry.
    const links = screen.getAllByRole('link', { name: /^Maya Santos/ });
    expect(links.length).toBeGreaterThanOrEqual(2);
    for (const link of links) expect(link).toHaveAttribute('href', `/requests/${maya.id}`);
    // The grid's small links are the one marked exception to the 40px target rule (24px).
    expect(within(grid).getByRole('link', { name: /^Maya Santos/ })).toHaveAttribute(
      'data-target',
      'dense',
    );
  });

  it('says AM or PM for a half day', () => {
    render(
      <LeaveCalendar
        {...props}
        requests={[leave({ startDate: '2026-12-10', endDate: '2026-12-10', endHalfDay: true })]}
      />,
    );
    const grid = screen.getByRole('table');
    expect(within(grid).getByText('AM')).toBeInTheDocument();
    expect(grid).toHaveTextContent('Maya Santos, Vacation, approved, morning only');
  });

  it(`shows ${ENTRIES_PER_DAY} people a day in the grid, then "+N more"`, () => {
    const names = ['Ana Cruz', 'Ben Dela', 'Carla Go', 'Dino Lim', 'Ella Tan'];
    render(
      <LeaveCalendar
        {...props}
        requests={names.map((name) =>
          leave({
            startDate: '2026-12-15',
            endDate: '2026-12-15',
            requester: { id: name, name, email: `${name}@example.com` },
          }),
        )}
      />,
    );
    const grid = screen.getByRole('table');
    expect(within(grid).getByText('+2 more')).toBeInTheDocument();
    expect(within(grid).queryByText('Ella Tan')).not.toBeInTheDocument();
    // …and the list under it names everyone.
    expect(screen.getAllByText('Ella Tan').length).toBeGreaterThan(0);
  });

  it('lists only the month’s own leave under the grid and on phones', () => {
    render(
      <LeaveCalendar
        {...props}
        requests={[
          leave({ startDate: '2026-12-22', endDate: '2026-12-22' }),
          leave({
            startDate: '2027-01-02',
            endDate: '2027-01-03',
            requester: { id: USER_IDS.liam, name: 'Liam Chen', email: 'liam@example.com' },
          }),
        ]}
      />,
    );
    // The grid's 2 and 3 January cells show Liam (next month's days are part of the grid)…
    expect(within(screen.getByRole('table')).getAllByText('Liam Chen')).toHaveLength(2);
    // …but the lists are December's: Liam isn't named outside the grid, and no January day.
    expect(screen.getAllByText('Liam Chen')).toHaveLength(2);
    expect(screen.queryByRole('heading', { name: /January/ })).not.toBeInTheDocument();
  });

  it('lists only the days someone is off for phones', () => {
    render(
      <LeaveCalendar
        {...props}
        requests={[leave({ startDate: '2026-12-21', endDate: '2026-12-22' })]}
      />,
    );
    const days = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(days).toEqual([
      'Leave requests this month',
      'Monday 21 December',
      'Tuesday 22 December',
    ]);
  });
});

describe('resolveCalendarView (TASK-039 AC2)', () => {
  it('gives a manager the team view only when asked', () => {
    expect(resolveCalendarView('team', 'manager')).toBe('team');
    expect(resolveCalendarView(undefined, 'manager')).toBe('mine'); // decision 4a
    expect(resolveCalendarView('mine', 'manager')).toBe('mine');
    expect(resolveCalendarView('everyone', 'manager')).toBe('mine');
  });

  it('gives an employee their own calendar, even when they ask for the team', () => {
    expect(resolveCalendarView('team', 'employee')).toBe('mine');
  });

  it('gives an HR admin the people they review when asked, and their own by default (TASK-040)', () => {
    expect(resolveCalendarView('team', 'hr_admin')).toBe('team');
    expect(resolveCalendarView(undefined, 'hr_admin')).toBe('mine');
  });
});

describe('TeamCalendar views (TASK-039)', () => {
  const props = { month: '2026-12', today: '2026-12-07' } as const;
  const daniel = { id: USER_IDS.daniel, name: 'Daniel Okafor', email: 'daniel@example.com' };

  it('Mine: the grid names the leave type, not you, and each entry opens its request', () => {
    const sick = leave({
      startDate: '2026-12-16',
      endDate: '2026-12-16',
      status: 'pending',
      decidedBy: null,
      decidedAt: null,
      decider: null,
      leaveType: { id: LEAVE_TYPE_IDS.sick, name: 'Sick', tracksBalance: true },
    });
    render(
      <LeaveCalendar
        {...props}
        view="mine"
        selfId={USER_IDS.maya}
        requests={[leave({ startDate: '2026-12-15', endDate: '2026-12-15' }), sick]}
      />,
    );
    const grid = screen.getByRole('table', { name: 'Your leave, December 2026' });
    expect(within(grid).getByText('Vacation')).toBeInTheDocument();
    expect(within(grid).getByText('Sick')).toBeInTheDocument();
    expect(within(grid).queryByText('Maya Santos')).not.toBeInTheDocument();
    expect(screen.getByText(/Pending — awaiting a decision/)).toBeInTheDocument();
    // Your pending leave opens its page, where Cancel is (TASK-041) — no separate Manage link.
    for (const link of screen.getAllByRole('link', { name: /^Sick/ })) {
      expect(link).toHaveAttribute('href', `/requests/${sick.id}`);
    }
    expect(screen.queryByRole('link', { name: /^Manage/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Review/ })).not.toBeInTheDocument();
  });

  it('Team: the manager’s own leave says "You" and never offers Review; a report’s pending does', () => {
    const pending = { status: 'pending' as const, decidedBy: null, decidedAt: null, decider: null };
    render(
      <LeaveCalendar
        {...props}
        view="team"
        selfId={USER_IDS.daniel}
        requests={[
          leave({ startDate: '2026-12-15', endDate: '2026-12-15', ...pending }),
          leave({
            startDate: '2026-12-15',
            endDate: '2026-12-15',
            userId: USER_IDS.daniel,
            requester: daniel,
            ...pending,
          }),
        ]}
      />,
    );
    const grid = screen.getByRole('table', { name: 'Team leave, December 2026' });
    expect(within(grid).getByText('You')).toBeInTheDocument();
    expect(within(grid).getByText('Maya Santos')).toBeInTheDocument();
    expect(
      screen.getAllByRole('link', { name: 'Review Maya Santos’s request' }).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: /Review Daniel/ })).not.toBeInTheDocument();
    // His own pending leave opens its page, where he can cancel it (TASK-041).
    expect(screen.getAllByRole('link', { name: /^You/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: /^Manage/ })).not.toBeInTheDocument();
  });

  it('People you review (TASK-040): names, "You", Review on others’ pending — with its own words', () => {
    const pending = { status: 'pending' as const, decidedBy: null, decidedAt: null, decider: null };
    const priya = { id: USER_IDS.priya, name: 'Priya Raman', email: 'priya@example.com' };
    const { unmount } = render(
      <LeaveCalendar
        {...props}
        view="review"
        selfId={USER_IDS.priya}
        requests={[
          leave({
            startDate: '2026-12-15',
            endDate: '2026-12-15',
            userId: USER_IDS.daniel,
            requester: daniel,
            ...pending,
          }),
          leave({
            startDate: '2026-12-16',
            endDate: '2026-12-16',
            userId: USER_IDS.priya,
            requester: priya,
            ...pending,
          }),
        ]}
      />,
    );
    const grid = screen.getByRole('table', { name: 'People you review, December 2026' });
    expect(within(grid).getByText('Daniel Okafor')).toBeInTheDocument();
    expect(within(grid).getByText('You')).toBeInTheDocument();
    expect(
      screen.getAllByRole('link', { name: 'Review Daniel Okafor’s request' }).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: /Review Priya/ })).not.toBeInTheDocument();
    unmount();
    render(<LeaveCalendar {...props} view="review" requests={[]} />);
    expect(
      screen.getByRole('heading', { name: 'Nobody you review is off in December 2026' }),
    ).toBeInTheDocument();
  });

  it('says whose leave is empty', () => {
    const { unmount } = render(<LeaveCalendar {...props} view="mine" requests={[]} />);
    expect(
      screen.getByRole('heading', { name: 'You have no leave in December 2026' }),
    ).toBeInTheDocument();
    unmount();
    render(<LeaveCalendar {...props} view="team" requests={[]} />);
    expect(
      screen.getByRole('heading', { name: 'Nobody on your team is off in December 2026' }),
    ).toBeInTheDocument();
  });
});
