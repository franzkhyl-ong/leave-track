import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { LeaveRequestForm } from '@/components/leave/leave-request-form';
import { type LeaveBalanceSummary, type LeaveType } from '@/lib/types/domain';

const vacation: LeaveType = { id: 'vac', name: 'Vacation', tracksBalance: true };
const unpaid: LeaveType = { id: 'unp', name: 'Unpaid', tracksBalance: false };
const balances: LeaveBalanceSummary[] = [
  { leaveType: vacation, confirmed: 3, pending: 1, asOf: '2026-11-01T00:00:00Z' },
  { leaveType: unpaid, confirmed: null, pending: 0, asOf: null },
];

function setup(props: Partial<Parameters<typeof LeaveRequestForm>[0]> = {}) {
  const user = userEvent.setup();
  render(<LeaveRequestForm leaveTypes={[vacation, unpaid]} balances={balances} {...props} />);
  return user;
}

async function fill(user: ReturnType<typeof userEvent.setup>, start: string, end: string) {
  await user.type(screen.getByLabelText(/start date/i), start);
  await user.type(screen.getByLabelText(/end date/i), end);
  await user.type(screen.getByLabelText(/reason/i), 'Family holiday');
}

describe('LeaveRequestForm', () => {
  it('shows an inline error when the end date is before the start date (US-01 AC2)', async () => {
    const onSubmit = vi.fn();
    const user = setup({ onSubmit });
    await fill(user, '2026-12-10', '2026-12-01');
    await user.click(screen.getByRole('button', { name: /submit request/i }));

    expect(screen.getByText(/can’t be before the start date/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/end date/i)).toHaveAttribute('aria-invalid', 'true');
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('warns but does not block when the request exceeds the balance (US-01 AC3)', async () => {
    const onSubmit = vi.fn().mockResolvedValue({ ok: true });
    const user = setup({ onSubmit });
    await fill(user, '2026-12-21', '2026-12-24'); // 4 weekdays > 2 remaining

    expect(screen.getByText(/more than your remaining balance/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /submit request/i }));
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(await screen.findByText(/request submitted/i)).toBeInTheDocument();
  });

  it('does not warn before dates are chosen, even when pending exceeds the balance', () => {
    render(
      <LeaveRequestForm
        leaveTypes={[vacation]}
        balances={[{ leaveType: vacation, confirmed: 3, pending: 4, asOf: null }]}
      />,
    );
    expect(screen.queryByText(/more than your remaining balance/i)).not.toBeInTheDocument();
  });

  it('never warns for untracked leave types (US-08 AC2)', async () => {
    const user = setup();
    await user.selectOptions(screen.getByLabelText(/leave type/i), 'unp');
    await fill(user, '2026-12-01', '2026-12-31');
    expect(screen.queryByText(/more than your remaining balance/i)).not.toBeInTheDocument();
  });

  it('explains that submission is not connected when no handler is wired (Day 0)', async () => {
    const user = setup();
    await fill(user, '2026-12-01', '2026-12-01');
    await user.click(screen.getByRole('button', { name: /submit request/i }));
    expect(screen.getByText(/submission isn’t connected yet/i)).toBeInTheDocument();
  });
});
