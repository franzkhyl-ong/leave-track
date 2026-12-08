import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LeaveRequestForm, type SubmitResult } from '@/components/leave/leave-request-form';
import { LEAVE_TYPE_IDS } from '@/lib/mock/fixtures';
import { type LeaveBalanceSummary, type LeaveType } from '@/lib/types/domain';

const vacation: LeaveType = { id: LEAVE_TYPE_IDS.vacation, name: 'Vacation', tracksBalance: true };
const unpaid: LeaveType = { id: LEAVE_TYPE_IDS.unpaid, name: 'Unpaid', tracksBalance: false };
const balances: LeaveBalanceSummary[] = [
  { leaveType: vacation, confirmed: 3, pending: 1, asOf: '2026-11-01T00:00:00Z' },
  { leaveType: unpaid, confirmed: null, pending: 0, asOf: null },
];

const submitted: SubmitResult = {
  ok: true,
  approver: { kind: 'manager', id: 'm', name: 'Daniel Okafor' },
  warning: null,
};

function setup(props: Partial<Parameters<typeof LeaveRequestForm>[0]> = {}) {
  const user = userEvent.setup();
  const onSubmit = vi.fn().mockResolvedValue(submitted);
  render(
    <LeaveRequestForm
      leaveTypes={[vacation, unpaid]}
      balances={balances}
      onSubmit={onSubmit}
      {...props}
    />,
  );
  return { user, onSubmit: (props.onSubmit as typeof onSubmit | undefined) ?? onSubmit };
}

async function fill(user: ReturnType<typeof userEvent.setup>, start: string, end: string) {
  await user.type(screen.getByLabelText(/start date/i), start);
  await user.type(screen.getByLabelText(/end date/i), end);
  await user.type(screen.getByLabelText(/reason/i), 'Family holiday');
}

const submit = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: /submit request/i }));

describe('LeaveRequestForm', () => {
  it('shows an inline error when the end date is before the start date (US-01 AC2)', async () => {
    const { user, onSubmit } = setup();
    await fill(user, '2026-12-10', '2026-12-01');
    await submit(user);

    expect(screen.getByText(/can’t be before the start date/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/end date/i)).toHaveAttribute('aria-invalid', 'true');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('moves focus to the first invalid field after a failed submit (US-06 — off-screen on phones)', async () => {
    const { user, onSubmit } = setup();
    await submit(user);
    expect(screen.getByLabelText(/start date/i)).toHaveFocus();

    await fill(user, '2026-12-10', '2026-12-01');
    await submit(user);
    expect(screen.getByLabelText(/end date/i)).toHaveFocus();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('warns but does not block when the request exceeds the balance (US-01 AC3)', async () => {
    const { user, onSubmit } = setup();
    await fill(user, '2026-12-21', '2026-12-24'); // 4 days > 2 remaining

    expect(screen.getByText(/more than your remaining balance/i)).toBeInTheDocument();
    await submit(user);
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(await screen.findByText(/request submitted/i)).toBeInTheDocument();
  });

  it('CTO: says more than earned is refused, not "you can still submit" (TASK-048)', async () => {
    const cto: LeaveType = {
      id: LEAVE_TYPE_IDS.cto,
      name: 'CTO',
      tracksBalance: false,
      credited: true,
    };
    const { user } = setup({
      leaveTypes: [cto],
      balances: [{ leaveType: cto, confirmed: 1, pending: 0, asOf: null }],
    });
    await user.selectOptions(screen.getByLabelText(/leave type/i), 'CTO');
    await fill(user, '2026-12-21', '2026-12-24');
    expect(screen.getByText('This is more CTO than you’ve earned')).toBeInTheDocument();
    expect(screen.getByText(/a request for more is refused/)).toBeInTheDocument();
    expect(screen.queryByText(/You can still submit/)).not.toBeInTheDocument();
  });

  it('does not warn before dates are chosen, even when pending exceeds the balance', () => {
    setup({ balances: [{ leaveType: vacation, confirmed: 3, pending: 4, asOf: null }] });
    expect(screen.queryByText(/more than your remaining balance/i)).not.toBeInTheDocument();
  });

  it('never warns for untracked leave types (US-08 AC2)', async () => {
    const { user } = setup();
    await user.selectOptions(screen.getByLabelText(/leave type/i), unpaid.id);
    await fill(user, '2026-12-01', '2026-12-31');
    expect(screen.queryByText(/more than your remaining balance/i)).not.toBeInTheDocument();
  });

  it('counts weekends as leave days', async () => {
    const { user } = setup();
    await fill(user, '2026-11-27', '2026-11-30'); // Fri–Mon
    expect(screen.getByText(/4 days of leave, weekends included/i)).toBeInTheDocument();
  });

  it('offers morning/afternoon for a single day and sends the half-day flag', async () => {
    const { user, onSubmit } = setup();
    await fill(user, '2026-12-01', '2026-12-01');
    await user.selectOptions(screen.getByLabelText(/duration/i), 'morning');
    expect(screen.getByText(/0\.5 days of leave/i)).toBeInTheDocument();

    await submit(user);
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ startHalfDay: false, endHalfDay: true }),
    );
  });

  it('offers half first/last days for a range and resets them when it becomes one day', async () => {
    const { user } = setup();
    await fill(user, '2026-12-01', '2026-12-03');
    await user.selectOptions(screen.getByLabelText(/first day/i), 'half');
    await user.selectOptions(screen.getByLabelText(/last day/i), 'half');
    expect(screen.getByText(/2 days of leave/i)).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/end date/i));
    await user.type(screen.getByLabelText(/end date/i), '2026-12-01');
    expect(screen.getByLabelText(/duration/i)).toHaveValue('full');
    expect(screen.getByText(/1 day of leave/i)).toBeInTheDocument();
  });

  it('names the manager who was notified and clears the form', async () => {
    const { user } = setup();
    await fill(user, '2026-12-01', '2026-12-02');
    await submit(user);
    expect(await screen.findByText(/daniel okafor has been notified/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/reason/i)).toHaveValue('');
  });

  it('clears prefilled dates after success instead of restoring them (no self-409)', async () => {
    const { user } = setup({
      defaultValues: { startDate: '2026-12-07', endDate: '2026-12-08', endHalfDay: true },
    });
    await user.type(screen.getByLabelText(/reason/i), 'Prefilled');
    await submit(user);
    await screen.findByText(/request submitted/i);
    expect(screen.getByLabelText(/start date/i)).toHaveValue('');
    expect(screen.getByLabelText(/end date/i)).toHaveValue('');
    expect(screen.getByLabelText(/leave type/i)).toHaveValue(vacation.id);
  });

  it('tells a user without a manager that HR will review (no-manager fallback)', async () => {
    const { user } = setup({
      onSubmit: vi.fn().mockResolvedValue({ ok: true, approver: { kind: 'hr' }, warning: null }),
    });
    await fill(user, '2026-12-01', '2026-12-02');
    await submit(user);
    expect(await screen.findByText(/hr has been notified/i)).toBeInTheDocument();
  });

  it('repeats the server’s over-balance warning after submitting', async () => {
    const { user } = setup({
      onSubmit: vi.fn().mockResolvedValue({
        ...submitted,
        warning: { leaveTypeName: 'Vacation', requested: 4, remaining: 2 },
      }),
    });
    await fill(user, '2026-12-01', '2026-12-04');
    await submit(user);
    expect(await screen.findByText(/submitted over your balance/i)).toBeInTheDocument();
    expect(screen.getByText(/4 days of vacation; you had 2 days left/i)).toBeInTheDocument();
  });

  it('shows the server’s error and keeps the input (e.g. overlapping dates)', async () => {
    const { user } = setup({
      onSubmit: vi
        .fn()
        .mockResolvedValue({ ok: false, error: 'These dates overlap your request for 1 Dec 2026' }),
    });
    await fill(user, '2026-12-01', '2026-12-02');
    await submit(user);
    expect(await screen.findByText(/couldn’t submit your request/i)).toBeInTheDocument();
    expect(screen.getByText(/overlap your request/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/reason/i)).toHaveValue('Family holiday');
  });
});
