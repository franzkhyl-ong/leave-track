import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PolicyEditor } from '@/components/leave/policy-editor';
import { PolicyHistory } from '@/components/leave/policy-history';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type LeaveType, type PolicyChange, type PolicyRow } from '@/lib/types/domain';

/** The HR policy editor and its history (TASK-022). The API is a fetch spy. */

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const TYPES: LeaveType[] = [
  { id: LEAVE_TYPE_IDS.vacation, name: 'Vacation', tracksBalance: true },
  { id: LEAVE_TYPE_IDS.sick, name: 'Sick', tracksBalance: true },
  { id: LEAVE_TYPE_IDS.unpaid, name: 'Unpaid', tracksBalance: false },
];
const row = (
  id: string,
  name: string,
  vacation: number | null,
  sick: number | null,
): PolicyRow => ({
  user: { id, name, email: `${name.split(' ')[0]!.toLowerCase()}@example.com`, role: 'employee' },
  managerName: 'Daniel Okafor',
  accruals: {
    [LEAVE_TYPE_IDS.vacation]: vacation,
    [LEAVE_TYPE_IDS.sick]: sick,
    [LEAVE_TYPE_IDS.unpaid]: null,
  },
});
const ROWS = [
  row(USER_IDS.maya, 'Maya Santos', 1.25, 0.83),
  row(USER_IDS.liam, 'Liam Chen', 1.25, null),
];

const fetchSpy = vi.fn();
function respond(body: unknown) {
  fetchSpy.mockResolvedValueOnce({ json: async () => body });
}
const sentChanges = (call = 0) =>
  JSON.parse((fetchSpy.mock.calls[call]![1] as RequestInit).body as string).changes;

beforeAll(() => {
  // jsdom has no <dialog> modal API.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});

beforeEach(() => {
  refresh.mockReset();
  fetchSpy.mockReset();
  vi.stubGlobal('fetch', fetchSpy);
});

describe('PolicyEditor', () => {
  it('edits one person: only Vacation and Sick are offered, and the shown rates go as expected', async () => {
    respond({ success: true, data: { changed: 1 } });
    const user = userEvent.setup();
    render(<PolicyEditor rows={ROWS} leaveTypes={TYPES} />);
    await user.click(screen.getAllByRole('button', { name: 'Edit Maya Santos’s rates' })[0]!);
    const dialog = screen.getByRole('dialog', { name: 'Maya Santos’s monthly accrual' });

    // TASK-022 AC3: no field for Unpaid.
    expect(within(dialog).queryByLabelText(/Unpaid/)).toBeNull();
    const vacation = within(dialog).getByLabelText('Vacation (days per month)');
    expect(vacation).toHaveValue(1.25);
    expect(vacation).toHaveAttribute('inputmode', 'decimal');

    await user.clear(vacation);
    await user.type(vacation, '2');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect(fetchSpy.mock.calls[0]![0]).toBe('/api/policies');
    // Only what changed (Sick was left alone); expected = the rate that was shown.
    expect(sentChanges()).toEqual([
      { userId: USER_IDS.maya, leaveTypeId: LEAVE_TYPE_IDS.vacation, rate: 2, expected: 1.25 },
    ]);
    expect(await screen.findByText(/Saved 1 rate change/)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();
  });

  it('shows each rate a year, and the typed rate a year as HR types (TASK-042)', async () => {
    const user = userEvent.setup();
    render(<PolicyEditor rows={ROWS} leaveTypes={TYPES} />);
    // In the table: 1.25 a month is 15 a year; 0.83 is 9.96; no policy says nothing more.
    expect(screen.getAllByText('= 15 days a year').length).toBeGreaterThan(0);
    expect(screen.getAllByText('= 9.96 days a year').length).toBeGreaterThan(0);

    await user.click(screen.getAllByRole('button', { name: 'Edit Maya Santos’s rates' })[0]!);
    const dialog = screen.getByRole('dialog', { name: 'Maya Santos’s monthly accrual' });
    const vacation = within(dialog).getByLabelText('Vacation (days per month)');
    expect(vacation).toHaveAccessibleDescription(/This rate = 15 days a year\.$/);
    await user.clear(vacation);
    await user.type(vacation, '1.5');
    expect(vacation).toHaveAccessibleDescription(/This rate = 18 days a year\.$/);
    // An invalid rate gets its error, never a yearly figure.
    await user.clear(vacation);
    await user.type(vacation, '9');
    expect(vacation).not.toHaveAccessibleDescription(/a year/);
  });

  it('checks the typed rate before sending anything', async () => {
    const user = userEvent.setup();
    render(<PolicyEditor rows={ROWS} leaveTypes={TYPES} />);
    await user.click(screen.getAllByRole('button', { name: 'Edit Maya Santos’s rates' })[0]!);
    const dialog = screen.getByRole('dialog');
    const vacation = within(dialog).getByLabelText('Vacation (days per month)');

    await user.clear(vacation);
    await user.type(vacation, '125');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText(/at most 5 days a month/)).toBeInTheDocument();
    expect(vacation).toHaveAttribute('aria-invalid', 'true');

    await user.clear(vacation);
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(await within(dialog).findByText('Enter a rate (0 for no accrual)')).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('leaves a type with no rate alone when it’s left empty', async () => {
    respond({ success: true, data: { changed: 1 } });
    const user = userEvent.setup();
    render(<PolicyEditor rows={ROWS} leaveTypes={TYPES} />);
    await user.click(screen.getAllByRole('button', { name: 'Edit Liam Chen’s rates' })[0]!);
    const dialog = screen.getByRole('dialog');
    const vacation = within(dialog).getByLabelText('Vacation (days per month)');
    await user.clear(vacation);
    await user.type(vacation, '1.5');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    expect(sentChanges()).toEqual([
      { userId: USER_IDS.liam, leaveTypeId: LEAVE_TYPE_IDS.vacation, rate: 1.5, expected: 1.25 },
    ]);
  });

  it('shows the bulk rate a year as HR types, and none while it isn’t a rate (TASK-051)', async () => {
    const user = userEvent.setup();
    render(<PolicyEditor rows={ROWS} leaveTypes={TYPES} />);
    await user.click(screen.getAllByRole('checkbox', { name: 'Select Maya Santos' })[0]!);
    const bulk = screen.getByRole('form', { name: 'Set one rate for the selected people' });
    const rate = within(bulk).getByLabelText('Days per month');
    // Empty: nothing yet.
    expect(rate).not.toHaveAccessibleDescription(/a year/);
    await user.type(rate, '0.43');
    expect(rate).toHaveAccessibleDescription('= 5.16 days a year');
    await user.clear(rate);
    await user.type(rate, '1.25');
    expect(rate).toHaveAccessibleDescription('= 15 days a year');
    // Over the 5-a-month limit, or not a number: no yearly figure.
    for (const bad of ['9', '-1']) {
      await user.clear(rate);
      await user.type(rate, bad);
      expect(rate).not.toHaveAccessibleDescription(/a year/);
    }
  });

  it('clears the bulk rate’s error as soon as it is edited, leaving only the yearly figure (code review)', async () => {
    const user = userEvent.setup();
    render(<PolicyEditor rows={ROWS} leaveTypes={TYPES} />);
    await user.click(screen.getAllByRole('checkbox', { name: 'Select Maya Santos' })[0]!);
    const bulk = screen.getByRole('form', { name: 'Set one rate for the selected people' });
    const rate = within(bulk).getByLabelText('Days per month');
    await user.click(within(bulk).getByRole('button', { name: 'Set rate for 1' }));
    expect(rate).toHaveAttribute('aria-invalid', 'true');
    await user.type(rate, '1.25');
    expect(rate).not.toHaveAttribute('aria-invalid');
    expect(rate).toHaveAccessibleDescription('= 15 days a year');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('sets one rate for several people, each with the rate it showed', async () => {
    respond({ success: true, data: { changed: 2 } });
    const user = userEvent.setup();
    render(<PolicyEditor rows={ROWS} leaveTypes={TYPES} />);
    await user.click(screen.getAllByRole('checkbox', { name: 'Select Maya Santos' })[0]!);
    await user.click(screen.getAllByRole('checkbox', { name: 'Select Liam Chen' })[0]!);

    const bulk = screen.getByRole('form', { name: 'Set one rate for the selected people' });
    expect(within(bulk).getByText('2 selected')).toBeInTheDocument();
    const type = within(bulk).getByLabelText('Leave type');
    expect(within(type).queryByRole('option', { name: 'Unpaid' })).toBeNull(); // AC3
    await user.selectOptions(type, 'Sick');
    await user.type(within(bulk).getByLabelText('Days per month'), '1');
    await user.click(within(bulk).getByRole('button', { name: 'Set rate for 2' }));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
    expect(sentChanges()).toEqual([
      { userId: USER_IDS.maya, leaveTypeId: LEAVE_TYPE_IDS.sick, rate: 1, expected: 0.83 },
      { userId: USER_IDS.liam, leaveTypeId: LEAVE_TYPE_IDS.sick, rate: 1, expected: null },
    ]);
    // The yearly preview is display only: the body carries rates, nothing else (TASK-051 AC3).
    expect(JSON.stringify(sentChanges())).not.toMatch(/year/);
    expect(await screen.findByText(/Saved 2 rate changes/)).toBeInTheDocument();
  });

  it('shows a 409 inside the dialog, refreshes, and a retry sends the latest rate', async () => {
    respond({
      success: false,
      error: {
        code: 'CONFLICT',
        message: 'Maya Santos’s Vacation rate changed since you opened it — reload to see it',
      },
    });
    const user = userEvent.setup();
    const { rerender } = render(<PolicyEditor rows={ROWS} leaveTypes={TYPES} />);
    await user.click(screen.getAllByRole('button', { name: 'Edit Maya Santos’s rates' })[0]!);
    const dialog = screen.getByRole('dialog');
    const vacation = within(dialog).getByLabelText('Vacation (days per month)');
    await user.clear(vacation);
    await user.type(vacation, '3');
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));

    // Inside the dialog — the page behind a modal is inert, so a message there would go unseen.
    expect(await within(dialog).findByText(/changed since you opened it/)).toBeInTheDocument();
    expect(within(dialog).getByText(/now the latest/)).toBeInTheDocument();
    expect(refresh).toHaveBeenCalled();

    // The refresh brings the other HR admin's rate (2.5); saving again compares against it.
    respond({ success: true, data: { changed: 1 } });
    rerender(
      <PolicyEditor
        rows={[row(USER_IDS.maya, 'Maya Santos', 2.5, 0.83), ROWS[1]!]}
        leaveTypes={TYPES}
      />,
    );
    expect(within(dialog).getByText(/Now: 2.5 d/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
    expect(sentChanges(1)).toEqual([
      { userId: USER_IDS.maya, leaveTypeId: LEAVE_TYPE_IDS.vacation, rate: 3, expected: 2.5 },
    ]);
  });

  it('counts only selected people still on the list after a refresh', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<PolicyEditor rows={ROWS} leaveTypes={TYPES} />);
    await user.click(screen.getAllByRole('checkbox', { name: 'Select Maya Santos' })[0]!);
    await user.click(screen.getAllByRole('checkbox', { name: 'Select Liam Chen' })[0]!);
    expect(screen.getByText('2 selected')).toBeInTheDocument();
    rerender(<PolicyEditor rows={[ROWS[0]!]} leaveTypes={TYPES} />); // Liam left
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set rate for 1' })).toBeInTheDocument();
  });
});

describe('PolicyHistory', () => {
  const CHANGES: PolicyChange[] = [
    {
      id: 'c1',
      changedAt: '2026-12-01T08:00:00Z',
      employee: { id: USER_IDS.maya, name: 'Maya Santos' },
      leaveTypeName: 'Vacation',
      oldRate: 1.25,
      newRate: 2,
      changedBy: { id: USER_IDS.priya, name: 'Priya Raman' },
      source: 'edit',
    },
    {
      id: 'c2',
      changedAt: '2026-11-30T08:00:00Z',
      employee: { id: USER_IDS.liam, name: 'Liam Chen' },
      leaveTypeName: 'Sick',
      oldRate: null,
      newRate: 0.83,
      changedBy: { id: USER_IDS.priya, name: 'Priya Raman' },
      source: 'import',
    },
  ];

  it('lists who changed what, from what to what, and how', () => {
    render(<PolicyHistory changes={CHANGES} />);
    expect(screen.getAllByText(/Maya Santos · Vacation:/)[0]).toHaveTextContent('1.25 d → 2 d');
    expect(screen.getAllByText(/Liam Chen · Sick:/)[0]).toHaveTextContent('none → 0.83 d');
    expect(screen.getAllByText('Staff import').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Edited').length).toBeGreaterThan(0);
  });

  it('has empty, loading and error states', () => {
    const { rerender, container } = render(<PolicyHistory changes={[]} />);
    expect(screen.getByText('No changes yet')).toBeInTheDocument();
    rerender(<PolicyHistory changes={[]} isLoading />);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    rerender(<PolicyHistory changes={[]} error="Database down" />);
    expect(screen.getByText('Couldn’t load recent changes')).toBeInTheDocument();
  });
});
