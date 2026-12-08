import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GrantCto } from '@/components/leave/grant-cto';
import { USER_IDS } from '@/lib/mock/fixtures';

/** TASK-046 — the "Credit CTO" dialog: who, which day, how much, why; the server decides. */

const fetchMock = vi.fn();
const grantees = [
  { id: USER_IDS.liam, name: 'Liam Chen' },
  { id: USER_IDS.maya, name: 'Maya Santos' },
];

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

async function openDialog() {
  const user = userEvent.setup();
  render(<GrantCto grantees={grantees} today="2026-12-08" />);
  await user.click(screen.getByRole('button', { name: 'Credit CTO' }));
  return { user, dialog: screen.getByRole('dialog', { name: 'Credit CTO' }) };
}

describe('GrantCto', () => {
  it('isn’t offered to someone with nobody to credit', () => {
    render(<GrantCto grantees={[]} today="2026-12-08" />);
    expect(screen.queryByRole('button', { name: 'Credit CTO' })).not.toBeInTheDocument();
  });

  it('checks the form before sending: a person, a day, half-day steps, a reason', async () => {
    const { user, dialog } = await openDialog();
    const days = within(dialog).getByLabelText(/Days to credit/);
    await user.clear(days);
    await user.type(days, '0.25');
    await user.click(within(dialog).getByRole('button', { name: 'Credit' }));
    expect(within(dialog).getByText('Choose who worked extra')).toBeInTheDocument();
    expect(within(dialog).getByText('Enter the day they worked')).toBeInTheDocument();
    expect(within(dialog).getByText('Credit at least half a day')).toBeInTheDocument();
    expect(within(dialog).getByText('Say what the extra work was')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    // The day can't be picked past today in the date picker either.
    expect(within(dialog).getByLabelText(/Day worked/)).toHaveAttribute('max', '2026-12-08');
  });

  it('sends the credit, then says what was credited and until when', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            creditId: 'c1',
            userId: USER_IDS.maya,
            name: 'Maya Santos',
            days: 1.5,
            workedOn: '2026-12-05',
            expiresOn: '2027-03-05',
          },
        }),
        { status: 201 },
      ),
    );
    const { user, dialog } = await openDialog();
    await user.selectOptions(within(dialog).getByLabelText(/Who worked extra/), 'Maya Santos');
    await user.type(within(dialog).getByLabelText(/Day worked/), '2026-12-05');
    const days = within(dialog).getByLabelText(/Days to credit/);
    await user.clear(days);
    await user.type(days, '1.5');
    await user.type(within(dialog).getByLabelText(/What was the extra work/), 'Saturday cutover');
    await user.click(within(dialog).getByRole('button', { name: 'Credit' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0]![0]).toBe('/api/cto-credits');
    expect(JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string)).toEqual({
      userId: USER_IDS.maya,
      days: 1.5,
      workedOn: '2026-12-05',
      reason: 'Saturday cutover',
    });
    expect(
      await screen.findByText('Credited 1.5 days of CTO to Maya Santos, usable until 5 Mar 2027.'),
    ).toBeInTheDocument();
  });

  it('shows the server’s refusal inside the dialog', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'That day was more than 3 months ago — its credit would already have expired',
          },
        }),
        { status: 400 },
      ),
    );
    const { user, dialog } = await openDialog();
    await user.selectOptions(within(dialog).getByLabelText(/Who worked extra/), 'Liam Chen');
    await user.type(within(dialog).getByLabelText(/Day worked/), '2026-08-01');
    await user.type(within(dialog).getByLabelText(/What was the extra work/), 'Old overtime');
    await user.click(within(dialog).getByRole('button', { name: 'Credit' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/already have expired/);
  });
});

describe('GrantCto — review fixes', () => {
  it('sends once, even if the form is submitted again while sending', async () => {
    let resolve!: (response: Response) => void;
    fetchMock.mockReturnValue(new Promise<Response>((r) => (resolve = r)));
    const { user, dialog } = await openDialog();
    await user.selectOptions(within(dialog).getByLabelText(/Who worked extra/), 'Liam Chen');
    await user.type(within(dialog).getByLabelText(/Day worked/), '2026-12-05');
    const reason = within(dialog).getByLabelText(/What was the extra work/);
    await user.type(reason, 'Cutover');
    await user.click(within(dialog).getByRole('button', { name: 'Credit' }));
    // Enter in a field while the first is in flight.
    await user.type(within(dialog).getByLabelText(/Day worked/), '{Enter}');
    resolve(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            creditId: 'c',
            userId: USER_IDS.liam,
            name: 'Liam Chen',
            days: 1,
            workedOn: '2026-12-05',
            expiresOn: '2027-03-05',
          },
        }),
        { status: 201 },
      ),
    );
    await screen.findByText(/^Credited 1 day of CTO to Liam Chen/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('an empty day count asks for one, rather than saying "at least half a day"', async () => {
    const { user, dialog } = await openDialog();
    await user.clear(within(dialog).getByLabelText(/Days to credit/));
    await user.click(within(dialog).getByRole('button', { name: 'Credit' }));
    expect(within(dialog).getByText('Choose how many days to credit')).toBeInTheDocument();
  });

  it('Cancel clears what was typed, like Escape', async () => {
    const { user, dialog } = await openDialog();
    await user.type(within(dialog).getByLabelText(/What was the extra work/), 'Draft');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Credit CTO' }));
    expect(
      within(screen.getByRole('dialog', { name: 'Credit CTO' })).getByLabelText(
        /What was the extra work/,
      ),
    ).toHaveValue('');
  });

  it('if the people couldn’t be loaded, says crediting is unavailable instead of hiding it', () => {
    render(
      <GrantCto grantees={[]} today="2026-12-08" error="We couldn’t load the people you review." />,
    );
    expect(screen.getByText('Crediting CTO is unavailable right now.')).toBeInTheDocument();
  });
});
