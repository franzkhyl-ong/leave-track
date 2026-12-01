// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type CurrentStaffMember,
  diffRoster,
  fingerprintOf,
  leavingError,
  parseStaffCsv,
  type RosterRow,
  validateRoster,
} from '@/lib/data/staff-import';

/**
 * TASK-020 — the staff file: parsing, every rule that rejects it (AC2), and the diff.
 * Pure functions; the database side is tests/db/staff-import.db.test.ts.
 */

const HEADER = 'name,email,role,manager_email';
const csv = (...lines: string[]) => [HEADER, ...lines].join('\n');

/** A small valid org: two HR admins, a manager with two reports. */
const ORG = [
  'Hana HR,hana@example.com,hr_admin,',
  'Ivan HR,ivan@example.com,hr_admin,',
  'Mona Manager,mona@example.com,manager,',
  'Eli Employee,eli@example.com,employee,mona@example.com',
  'Fay Employee,fay@example.com,employee,mona@example.com',
];

function rowsOf(text: string): RosterRow[] {
  const parsed = parseStaffCsv(text);
  expect(parsed.fileErrors).toEqual([]);
  expect(parsed.rowErrors).toEqual([]);
  return parsed.rows;
}

const errorsOf = (text: string, importer = 'hana@example.com') => {
  const parsed = parseStaffCsv(text);
  if (parsed.fileErrors.length || parsed.rowErrors.length) return parsed;
  return validateRoster(parsed.rows, importer);
};

describe('reading the file', () => {
  it('reads rows with spreadsheet row numbers, lower-cased emails and tidy names', () => {
    const rows = rowsOf(csv('  Hana   HR , Hana@Example.com ,HR Admin,', ...ORG.slice(1)));
    expect(rows[0]).toEqual({
      line: 2,
      name: 'Hana HR',
      email: 'hana@example.com',
      role: 'hr_admin',
      managerEmail: null,
    });
    expect(rows[3]).toMatchObject({ line: 5, managerEmail: 'mona@example.com' });
  });

  it('handles quotes, commas in names, a byte-order mark, CRLF and header case', () => {
    const text =
      '﻿Name,EMAIL,Role,Manager Email\r\n"Okafor, Daniel",daniel@example.com,Manager,\r\n';
    expect(rowsOf(text)[0]).toMatchObject({ name: 'Okafor, Daniel', role: 'manager' });
  });

  it('ignores extra columns and blank lines', () => {
    const rows = rowsOf(`${HEADER},department\n\nEli,eli@example.com,employee,,Sales\n\n`);
    expect(rows).toHaveLength(1);
  });

  it('names missing columns', () => {
    expect(parseStaffCsv('name,email\nEli,eli@example.com').fileErrors[0]).toMatch(
      /Missing columns: role, manager_email/,
    );
  });

  it('refuses an empty file and one over 5,000 rows', () => {
    expect(parseStaffCsv(HEADER).fileErrors[0]).toMatch(/no staff rows/);
    const big = csv(
      ...Array.from({ length: 5_001 }, (_, i) => `P${i},p${i}@example.com,employee,`),
    );
    expect(parseStaffCsv(big).fileErrors[0]).toMatch(/more than 5000 rows/);
  });

  it('rejects an unknown role on its row', () => {
    expect(parseStaffCsv(csv('Eli,eli@example.com,boss,')).rowErrors).toEqual([
      { line: 2, column: 'role', message: expect.stringMatching(/Unknown role “boss”/) },
    ]);
  });
});

describe('row numbers match the spreadsheet (code review)', () => {
  it('counts blank lines and line breaks inside quoted names', () => {
    const text = `${HEADER}\n\nAna,ana@example.com,employee,\n"Bo\nBo",bo@example.com,employee,\n\r\nCy,cy@example.com,boss,\n`;
    const parsed = parseStaffCsv(text);
    expect(parsed.rows.map((row) => row.line)).toEqual([3, 4, 7]);
    expect(parsed.rowErrors).toEqual([{ line: 7, column: 'role', message: expect.any(String) }]);
  });
});

describe('rules that reject the whole file (TASK-020 AC2)', () => {
  it('accepts a valid org', () => {
    expect(errorsOf(csv(...ORG))).toEqual({ fileErrors: [], rowErrors: [] });
  });

  it.each([
    ['a missing name', ',x@example.com,employee,', 'name', /Name is required/],
    ['a bad email', 'Xavier,not-an-email,employee,', 'email', /Not a valid email/],
    [
      'an unknown manager',
      'Xavier,x@example.com,employee,ghost@example.com',
      'manager_email',
      /isn’t in the file/,
    ],
    [
      'an employee as manager',
      'Xavier,x@example.com,employee,eli@example.com',
      'manager_email',
      /listed as an employee/,
    ],
    [
      'their own manager',
      'Xavier,x@example.com,manager,x@example.com',
      'manager_email',
      /their own manager/,
    ],
  ])('reports %s on its row', (_, line, column, message) => {
    const { rowErrors } = errorsOf(csv(...ORG, line));
    expect(rowErrors).toEqual([{ line: 7, column, message: expect.stringMatching(message) }]);
  });

  it('rejects a name with a hidden control character (a NUL would fail in the database)', () => {
    const { rowErrors } = errorsOf(csv(...ORG, 'Xa\u0000vier,x@example.com,employee,'));
    expect(rowErrors).toEqual([
      { line: 7, column: 'name', message: 'Name contains a hidden control character' },
    ]);
  });

  it('doesn’t pile role-based errors on top of an unreadable role (code review)', () => {
    // Hana is the importer and one of the two HR admins; her role is a typo. Mona's reports
    // would otherwise be told their manager is "an employee".
    const parsed = parseStaffCsv(
      csv(
        'Hana HR,hana@example.com,hr admn,',
        ...ORG.slice(1, 2),
        'Mona Manager,mona@example.com,mangaer,',
        ...ORG.slice(3),
      ),
    );
    const validated = validateRoster(parsed.rows, 'hana@example.com', parsed.badRoleEmails);
    expect(parsed.rowErrors.map((error) => `${error.line} ${error.column}`)).toEqual([
      '2 role',
      '4 role',
    ]);
    expect(validated).toEqual({ fileErrors: [], rowErrors: [] });
  });

  it('reports a duplicate email (any case) on the later row', () => {
    const { rowErrors } = errorsOf(csv(...ORG, 'Eli Again,ELI@example.com,employee,'));
    expect(rowErrors).toEqual([
      { line: 7, column: 'email', message: 'eli@example.com is already on row 5' },
    ]);
  });

  it('reports a manager loop on every row in it, short or long', () => {
    const two = errorsOf(
      csv(
        ...ORG,
        'Ann,ann@example.com,manager,bob@example.com',
        'Bob,bob@example.com,manager,ann@example.com',
      ),
    );
    expect(two.rowErrors.map((error) => error.line)).toEqual([7, 8]);
    expect(two.rowErrors[0]!.message).toMatch(
      /loop: ann@example.com → bob@example.com → ann@example.com/,
    );

    const three = errorsOf(
      csv(
        ...ORG,
        'Ann,ann@example.com,manager,bob@example.com',
        'Bob,bob@example.com,manager,cy@example.com',
        'Cy,cy@example.com,manager,ann@example.com',
        'Dee,dee@example.com,employee,ann@example.com', // reports into the loop, isn't part of it
      ),
    );
    expect(three.rowErrors.map((error) => error.line)).toEqual([7, 8, 9]);
  });

  it('needs at least 2 HR admins (#26)', () => {
    const { fileErrors } = errorsOf(csv(...ORG.slice(0, 1), ...ORG.slice(2)));
    expect(fileErrors).toEqual([expect.stringMatching(/lists 1 HR admin; at least 2/)]);
  });

  it('won’t remove, or demote, the HR admin running it', () => {
    expect(errorsOf(csv(...ORG.slice(1)), 'hana@example.com').fileErrors).toContainEqual(
      expect.stringMatching(/You aren’t in the file/),
    );
    const demoted = csv(
      'Hana HR,hana@example.com,employee,',
      ...ORG.slice(1),
      'Jo HR,jo@example.com,hr_admin,',
    );
    expect(errorsOf(demoted).fileErrors).toEqual([expect.stringMatching(/changes your own role/)]);
  });
});

describe('what an import changes', () => {
  const member = (row: Partial<CurrentStaffMember> & { email: string }): CurrentStaffMember => ({
    id: row.email,
    name: row.email.split('@')[0]!,
    role: 'employee',
    managerEmail: null,
    active: true,
    ...row,
  });

  it('sorts people into added, updated, returning, leaving and unchanged', () => {
    const rows = rowsOf(csv(...ORG));
    const current = [
      member({ email: 'hana@example.com', name: 'Hana HR', role: 'hr_admin' }),
      member({ email: 'ivan@example.com', name: 'Ivan HR', role: 'manager' }),
      member({ email: 'mona@example.com', name: 'Mona Manager', role: 'manager', active: false }),
      member({ email: 'eli@example.com', name: 'Eli Employee', managerEmail: 'ivan@example.com' }),
      member({ email: 'zed@example.com', name: 'Zed' }),
      member({ email: 'old@example.com', name: 'Old', active: false }),
    ];
    const diff = diffRoster(rows, current);
    expect(diff.added.map((row) => row.email)).toEqual(['fay@example.com']);
    expect(diff.updated).toEqual([
      { name: 'Ivan HR', email: 'ivan@example.com', changes: ['role: manager → hr_admin'] },
      {
        name: 'Eli Employee',
        email: 'eli@example.com',
        changes: ['manager: ivan@example.com → mona@example.com'],
      },
    ]);
    expect(diff.reactivated.map((person) => person.email)).toEqual(['mona@example.com']);
    // Only current staff can leave; someone who already left stays as they are.
    expect(diff.leaving).toEqual([{ name: 'Zed', email: 'zed@example.com' }]);
    expect(diff.unchanged).toBe(1);
  });

  it('refuses a file that would mark more than 10% (and at least 5) as leavers', () => {
    expect(leavingError(4, 10)).toBeNull(); // under the floor of 5
    expect(leavingError(5, 50)).toBeNull(); // exactly 10%
    expect(leavingError(6, 50)).toMatch(/6 of 50 current staff/);
    expect(leavingError(80, 800)).toBeNull();
    expect(leavingError(81, 800)).not.toBeNull();
  });

  it('fingerprints the file and the staff it was checked against — order doesn’t matter', () => {
    const rows = rowsOf(csv(...ORG));
    const current = [member({ email: 'hana@example.com' })];
    const same = fingerprintOf([...rows].reverse(), current);
    expect(fingerprintOf(rows, current)).toBe(same);
    expect(fingerprintOf(rows, [member({ email: 'hana@example.com', role: 'manager' })])).not.toBe(
      same,
    );
    expect(fingerprintOf(rows.slice(1), current)).not.toBe(same);
  });
});

describe('the presentation’s demo staff file (docs/demo/demo-staff.csv, TASK-021)', () => {
  it('imports cleanly for its first HR admin — even after "yourname" is replaced', () => {
    const text = readFileSync('docs/demo/demo-staff.csv', 'utf8');
    for (const file of [text, text.replaceAll('yourname', 'franz.example')]) {
      const parsed = parseStaffCsv(file);
      expect(parsed.fileErrors).toEqual([]);
      expect(parsed.rowErrors).toEqual([]);
      const importer = parsed.rows[0]!.email;
      expect(validateRoster(parsed.rows, importer)).toEqual({ fileErrors: [], rowErrors: [] });
      expect(parsed.rows.filter((row) => row.role === 'hr_admin')).toHaveLength(2);
      expect(parsed.rows).toHaveLength(12);
    }
  });
});
