import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CtoAuditTable } from '@/components/leave/cto-audit-table';
import { USER_IDS } from '@/lib/mock/fixtures';
import { type CtoAuditEntry } from '@/lib/types/domain';

/** TASK-048 — HR's CTO record table. */

const entry = (fields: Partial<CtoAuditEntry> = {}): CtoAuditEntry => ({
  id: '00000000-0000-4000-8000-000000000c01',
  kind: 'granted',
  employee: { id: USER_IDS.maya, name: 'Maya Santos' },
  days: 1,
  workedOn: '2026-11-30',
  expiresOn: '2027-02-28',
  reason: 'Worked the holiday',
  decisionReason: null,
  by: { id: USER_IDS.daniel, name: 'Daniel Okafor', role: 'manager' },
  occurredAt: '2026-12-01T01:30:00.000Z',
  ...fields,
});

describe('CtoAuditTable', () => {
  it('names what happened in words, with who and the use-by day', () => {
    render(
      <CtoAuditTable
        entries={[
          entry(),
          entry({
            id: 'r',
            kind: 'claim_rejected',
            expiresOn: null,
            decisionReason: 'Normal shift',
          }),
        ]}
      />,
    );
    const table = screen.getByRole('table', {
      name: 'CTO credits and rejected claims, newest first',
    });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent(
      /Maya Santos.*Credited.*1.*30 Nov 2026.*28 Feb 2027.*Daniel Okafor \(Manager\)/,
    );
    expect(rows[1]).toHaveTextContent(/Claim rejected.*Rejected: “Normal shift”/);
    // Days is a bare number, as in the CSV: the header already says what it counts.
    expect(within(rows[0]!).getByText('1')).toBeInTheDocument();
    expect(rows[0]).not.toHaveTextContent(/\d days?\b/);
  });

  it('empty and error states', () => {
    const { unmount } = render(<CtoAuditTable entries={[]} />);
    expect(
      screen.getByRole('heading', { name: 'No CTO credits or claims match' }),
    ).toBeInTheDocument();
    unmount();
    render(<CtoAuditTable entries={[]} error="We couldn’t load the CTO record." />);
    expect(screen.getByRole('alert')).toHaveTextContent('We couldn’t load the CTO record.');
  });
});
