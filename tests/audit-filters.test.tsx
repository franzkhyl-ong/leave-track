import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AuditFilters } from '@/components/leave/audit-filters';
import { USER_IDS } from '@/lib/mock/fixtures';

/**
 * The audit filters' date note (fix after TASK-038): one note under the row, so every control
 * lines up on desktop — and both dates still point to it for screen readers.
 */

const employees = [{ id: USER_IDS.maya, name: 'Maya Santos' }];

describe('AuditFilters', () => {
  it('describes both dates with one shared note, said once', () => {
    render(<AuditFilters employees={employees} values={{}} />);
    const note = screen.getByText(
      'Dates are Philippine time, and both the From and To days are included.',
    );
    for (const label of ['From', 'To']) {
      const input = screen.getByLabelText(label);
      expect(input).toHaveAttribute('aria-describedby', note.id);
      expect(input).toHaveAccessibleDescription(note.textContent!);
    }
    expect(screen.queryByText(/this day is included/)).not.toBeInTheDocument();
  });

  it('leaves the employee field without the date note', () => {
    render(<AuditFilters employees={employees} values={{}} />);
    expect(screen.getByLabelText('Employee')).not.toHaveAttribute('aria-describedby');
  });
});
