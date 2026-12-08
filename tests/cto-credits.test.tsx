import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BalanceCard } from '@/components/leave/balance-card';
import { CtoCredits } from '@/components/leave/cto-credits';
import { LeaveTypeTag, leaveTypeTone } from '@/components/leave/leave-type-tag';
import { LEAVE_TYPE_IDS, USER_IDS } from '@/lib/mock/fixtures';
import { type CtoCredit } from '@/lib/types/domain';

/** TASK-045 — CTO on the balance page: its card, its credits, its colour. */

const cto = { id: LEAVE_TYPE_IDS.cto, name: 'CTO', tracksBalance: false, credited: true };
const credit = (fields: Partial<CtoCredit> = {}): CtoCredit => ({
  id: 'c1',
  days: 1,
  remaining: 1,
  workedOn: '2026-11-30',
  expiresOn: '2027-02-28',
  reason: 'Worked the Bonifacio Day holiday',
  grantedBy: { id: USER_IDS.daniel, name: 'Daniel Okafor' },
  status: 'active',
  ...fields,
});

describe('BalanceCard for CTO (AC3)', () => {
  it('shows what is available and when the soonest credit runs out — never an accrual date', () => {
    render(
      <BalanceCard
        summary={{
          leaveType: cto,
          confirmed: 1.5,
          pending: 0,
          asOf: null,
          nextExpiry: { days: 0.5, expiresOn: '2026-12-20' },
        }}
      />,
    );
    expect(screen.getByText('1.5')).toBeInTheDocument();
    expect(
      screen.getByText('Earned as credits · 0.5 days must be used by 20 Dec 2026'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/accrual/)).not.toBeInTheDocument();
  });

  it('with no credits: 0 available, and how CTO is earned', () => {
    render(
      <BalanceCard
        summary={{ leaveType: cto, confirmed: 0, pending: 0, asOf: null, nextExpiry: null }}
      />,
    );
    expect(screen.getByText('Earned as credits when you work extra')).toBeInTheDocument();
    expect(screen.queryByText('Not tracked')).not.toBeInTheDocument();
  });
});

describe('CtoCredits (AC3)', () => {
  it('a table of credits: when worked, earned, left, use-by, and status in words', () => {
    render(
      <CtoCredits
        credits={[
          credit({
            id: 'a',
            workedOn: '2026-09-20',
            expiresOn: '2026-12-20',
            days: 0.5,
            remaining: 0.5,
            status: 'expired',
          }),
          credit({ id: 'b' }),
        ]}
      />,
    );
    const table = screen.getByRole('table', { name: 'Your CTO credits, soonest to expire first' });
    const rows = within(table).getAllByRole('row').slice(1);
    // An expired credit has nothing left to use, so "Left" says so instead of a number.
    expect(rows[0]).toHaveTextContent(
      /20 Sept 2026.*0\.5 days.*None, expired.*20 Dec 2026.*Expired/,
    );
    expect(rows[1]).toHaveTextContent(/30 Nov 2026.*1 day.*1 day.*28 Feb 2027.*Usable/);
    expect(within(table).getAllByText('Daniel Okafor')).toHaveLength(2);
  });

  it('empty: says how CTO is earned and how long it lasts', () => {
    render(<CtoCredits credits={[]} />);
    expect(screen.getByRole('heading', { name: 'No CTO credits yet' })).toBeInTheDocument();
    expect(screen.getByText(/can be used for 3 months/)).toBeInTheDocument();
  });

  it('loading and error states', () => {
    const { unmount } = render(<CtoCredits credits={[]} isLoading />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading your CTO credits…');
    unmount();
    render(<CtoCredits credits={[]} error="We couldn’t load your CTO credits." />);
    expect(screen.getByRole('alert')).toHaveTextContent('We couldn’t load your CTO credits.');
  });
});

describe('LeaveTypeTag for CTO (AC1)', () => {
  it('has its own colour, and always its name in words', () => {
    expect(leaveTypeTone('CTO')).toBe('cto');
    render(<LeaveTypeTag name="CTO" />);
    expect(screen.getByText('CTO')).toBeInTheDocument();
  });
});
