import { createHash } from 'node:crypto';
import Papa from 'papaparse';
import type postgres from 'postgres';
import { z } from 'zod';
import { AppError } from '@/lib/api/errors';
import { getDb } from '@/lib/db/client';
import {
  type PersonRef,
  type Role,
  type RowError,
  type StaffChange,
  type StaffColumn,
  type StaffImportPreview,
  type StaffImportResult,
} from '@/lib/types/domain';

export type { RowError, StaffImportPreview, StaffImportResult };

/**
 * Staff and org-chart import (TASK-020). HR uploads the WHOLE staff list as CSV:
 * people in it are added or updated, current staff missing from it become leavers
 * (`users.deactivated_at`, never deleted — BR-04). A preview shows what would change;
 * applying re-checks it against a fingerprint, so what is applied is what was previewed.
 *
 * Pure steps (parse → validate → diff) are exported for tests; the SQL lives in
 * `loadCurrentStaff`, `previewStaffImport` and `applyStaffImport`.
 */

export const MAX_FILE_BYTES = 1_000_000;
export const MAX_ROWS = 5_000;
export const REQUIRED_COLUMNS: readonly StaffColumn[] = ['name', 'email', 'role', 'manager_email'];
/** A file that would mark more than this share of current staff as leavers is refused… */
export const MAX_LEAVING_SHARE = 0.1;
/** …once it is at least this many people (a small org could otherwise never lose one). */
export const LEAVING_FLOOR = 5;
export const MIN_HR_ADMINS = 2;
/** New staff start on these monthly accruals; HR changes them later (TASK-022). */
export const DEFAULT_POLICIES: Readonly<Record<string, number>> = { Vacation: 1.25, Sick: 0.83 };

const MANAGER_ROLES: readonly Role[] = ['manager', 'hr_admin'];
const emailCheck = z.email().max(254);

export interface RosterRow {
  /** The spreadsheet row: the header is row 1, so the first person is row 2. */
  line: number;
  name: string;
  email: string;
  role: Role;
  managerEmail: string | null;
}

export interface RosterDiff {
  added: RosterRow[];
  updated: StaffChange[];
  reactivated: StaffChange[];
  leaving: PersonRef[];
  unchanged: number;
}

export interface CurrentStaffMember {
  id: string;
  name: string;
  email: string;
  role: Role;
  managerEmail: string | null;
  active: boolean;
}

// ── Parse ────────────────────────────────────────────────────────────────────

interface ParsedFile {
  rows: RosterRow[];
  fileErrors: string[];
  rowErrors: RowError[];
  /** Rows whose role couldn't be read: their role-based checks would only add noise. */
  badRoleEmails: Set<string>;
}

const ROLE_ALIASES: Record<string, Role> = {
  employee: 'employee',
  manager: 'manager',
  hr_admin: 'hr_admin',
  hr: 'hr_admin',
};

function parseRole(value: string): Role | null {
  const key = value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return ROLE_ALIASES[key] ?? null;
}

/**
 * Reads the CSV. Unknown extra columns are ignored; a byte-order mark and CRLF are fine. Each row
 * keeps its real spreadsheet row number — counted from the file, so blank lines and names with a
 * line break inside quotes don't shift the numbers HR is shown.
 */
export function parseStaffCsv(text: string): ParsedFile {
  const clean = text.replace(/^\uFEFF/, '');
  // Line numbers from character positions: papaparse reports where each row ends.
  let counted = 0;
  let newlines = 0;
  const lineAt = (position: number) => {
    for (; counted < position; counted += 1) if (clean[counted] === '\n') newlines += 1;
    return newlines + 1;
  };
  const records: { record: Record<string, string>; line: number }[] = [];
  const rowErrors: RowError[] = [];
  let fields: string[] = [];
  let rowStart = clean.indexOf('\n') + 1;
  let tooMany = false;
  Papa.parse<Record<string, string>>(clean, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (header) => header.trim().toLowerCase().replace(/\s+/g, '_'),
    step: (result, parser) => {
      fields = result.meta.fields ?? fields;
      let start = rowStart;
      while (clean[start] === '\r' || clean[start] === '\n') start += 1;
      const line = lineAt(start);
      rowStart = result.meta.cursor;
      if (records.length >= MAX_ROWS) {
        tooMany = true;
        parser.abort();
        return;
      }
      records.push({ record: result.data, line });
      for (const error of result.errors) {
        rowErrors.push({ line, column: null, message: `Couldn’t read this row: ${error.message}` });
      }
    },
  });
  if (rowStart === 0 || fields.length === 0) {
    fields =
      Papa.parse<string[]>(clean, { preview: 1 }).data[0]?.map((header) =>
        header.trim().toLowerCase().replace(/\s+/g, '_'),
      ) ?? [];
  }
  const missing = REQUIRED_COLUMNS.filter((column) => !fields.includes(column));
  if (missing.length > 0) {
    return {
      rows: [],
      rowErrors: [],
      badRoleEmails: new Set(),
      fileErrors: [
        `Missing column${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. The first row must be: ${REQUIRED_COLUMNS.join(',')}`,
      ],
    };
  }
  if (tooMany) {
    return {
      rows: [],
      rowErrors: [],
      badRoleEmails: new Set(),
      fileErrors: [`The file has more than ${MAX_ROWS} rows, the limit.`],
    };
  }

  const rows: RosterRow[] = [];
  const badRoleEmails = new Set<string>();
  for (const { record, line } of records) {
    const role = parseRole(record.role ?? '');
    const email = (record.email ?? '').trim().toLowerCase();
    if (!role) {
      badRoleEmails.add(email);
      rowErrors.push({
        line,
        column: 'role',
        message: `Unknown role “${(record.role ?? '').trim()}”: use employee, manager or hr_admin`,
      });
    }
    rows.push({
      line,
      name: (record.name ?? '').trim().replace(/\s+/g, ' '),
      email,
      role: role ?? 'employee',
      managerEmail: (record.manager_email ?? '').trim().toLowerCase() || null,
    });
  }
  return {
    rows,
    rowErrors,
    badRoleEmails,
    fileErrors: records.length === 0 ? ['The file has no staff rows.'] : [],
  };
}

// ── Validate ─────────────────────────────────────────────────────────────────

/** Row-level checks (AC2) and the file-level safeguards (at least 2 HR admins, no self-lockout). */
export function validateRoster(
  rows: RosterRow[],
  importerEmail: string,
  /** Rows whose role couldn't be read (already reported): skip checks that depend on it. */
  badRoleEmails: ReadonlySet<string> = new Set(),
): { fileErrors: string[]; rowErrors: RowError[] } {
  const rowErrors: RowError[] = [];
  const firstLine = new Map<string, number>();
  const byEmail = new Map<string, RosterRow>();

  for (const row of rows) {
    if (!row.name) rowErrors.push({ line: row.line, column: 'name', message: 'Name is required' });
    else if (/[\u0000-\u001f\u007f]/.test(row.name)) {
      // Postgres text can't hold a NUL; other control characters are never meant.
      rowErrors.push({
        line: row.line,
        column: 'name',
        message: 'Name contains a hidden control character',
      });
    } else if (row.name.length > 200) {
      rowErrors.push({ line: row.line, column: 'name', message: 'Name is over 200 characters' });
    }
    if (!emailCheck.safeParse(row.email).success) {
      rowErrors.push({ line: row.line, column: 'email', message: 'Not a valid email address' });
      continue;
    }
    const earlier = firstLine.get(row.email);
    if (earlier !== undefined) {
      rowErrors.push({
        line: row.line,
        column: 'email',
        message: `${row.email} is already on row ${earlier}`,
      });
      continue;
    }
    firstLine.set(row.email, row.line);
    byEmail.set(row.email, row);
  }

  for (const row of byEmail.values()) {
    if (!row.managerEmail) continue;
    const manager = byEmail.get(row.managerEmail);
    if (row.managerEmail === row.email) {
      rowErrors.push({
        line: row.line,
        column: 'manager_email',
        message: 'Someone can’t be their own manager',
      });
    } else if (!manager) {
      rowErrors.push({
        line: row.line,
        column: 'manager_email',
        message: `Manager ${row.managerEmail} isn’t in the file — the file must list everyone`,
      });
    } else if (!badRoleEmails.has(manager.email) && !MANAGER_ROLES.includes(manager.role)) {
      rowErrors.push({
        line: row.line,
        column: 'manager_email',
        message: `Manager ${row.managerEmail} is listed as an employee — a manager must be a manager or hr_admin`,
      });
    }
  }

  // Manager cycles (A → B → A, or longer): reported on every row in the loop.
  const state = new Map<string, 'visiting' | 'done'>();
  const inCycle = new Map<string, string[]>();
  for (const start of byEmail.keys()) {
    const path: string[] = [];
    let current: string | null = start;
    while (current && byEmail.has(current) && state.get(current) !== 'done') {
      if (state.get(current) === 'visiting') {
        const loop = path.slice(path.indexOf(current));
        for (const email of loop) inCycle.set(email, [...loop, current]);
        break;
      }
      state.set(current, 'visiting');
      path.push(current);
      const next: string | null = byEmail.get(current)?.managerEmail ?? null;
      current = next === current ? null : next;
    }
    for (const email of path) state.set(email, 'done');
  }
  for (const [email, loop] of inCycle) {
    rowErrors.push({
      line: byEmail.get(email)!.line,
      column: 'manager_email',
      message: `Managers go round in a loop: ${loop.join(' → ')}`,
    });
  }

  const fileErrors: string[] = [];
  // With an unreadable role somewhere, the HR count and your own role aren't known yet.
  const rolesKnown = badRoleEmails.size === 0;
  const hrAdmins = [...byEmail.values()].filter((row) => row.role === 'hr_admin').length;
  if (rolesKnown && rows.length > 0 && hrAdmins < MIN_HR_ADMINS) {
    fileErrors.push(
      `The file lists ${hrAdmins} HR admin${hrAdmins === 1 ? '' : 's'}; at least ${MIN_HR_ADMINS} are needed, so HR leave always has a reviewer.`,
    );
  }
  const importer = byEmail.get(importerEmail);
  if (rows.length > 0 && !importer) {
    fileErrors.push('You aren’t in the file — an import can’t remove the HR admin running it.');
  } else if (rolesKnown && importer && importer.role !== 'hr_admin') {
    fileErrors.push(
      'The file changes your own role — an import can’t take HR access from the person running it.',
    );
  }

  rowErrors.sort((a, b) => a.line - b.line);
  return { fileErrors, rowErrors };
}

// ── Diff ─────────────────────────────────────────────────────────────────────

/** What applying `rows` would change, matched on lower-cased email. */
export function diffRoster(rows: RosterRow[], current: CurrentStaffMember[]): RosterDiff {
  const existing = new Map(current.map((member) => [member.email, member]));
  const listed = new Set(rows.map((row) => row.email));
  const diff: RosterDiff = { added: [], updated: [], reactivated: [], leaving: [], unchanged: 0 };

  for (const row of rows) {
    const member = existing.get(row.email);
    if (!member) {
      diff.added.push(row);
      continue;
    }
    const changes: string[] = [];
    if (member.name !== row.name) changes.push(`name: ${member.name} → ${row.name}`);
    if (member.role !== row.role) changes.push(`role: ${member.role} → ${row.role}`);
    if (member.managerEmail !== row.managerEmail) {
      changes.push(
        `manager: ${member.managerEmail ?? 'none (HR)'} → ${row.managerEmail ?? 'none (HR)'}`,
      );
    }
    const person = { name: row.name, email: row.email, changes };
    if (!member.active) diff.reactivated.push(person);
    else if (changes.length > 0) diff.updated.push(person);
    else diff.unchanged += 1;
  }
  for (const member of current) {
    if (member.active && !listed.has(member.email)) {
      diff.leaving.push({ name: member.name, email: member.email });
    }
  }
  return diff;
}

/** The safety stop on leavers: refuses a file that looks incomplete. */
export function leavingError(leaving: number, activeStaff: number): string | null {
  if (leaving < LEAVING_FLOOR || leaving <= activeStaff * MAX_LEAVING_SHARE) return null;
  return `This file would mark ${leaving} of ${activeStaff} current staff as leavers (more than ${MAX_LEAVING_SHARE * 100}%). Check it is the complete staff list.`;
}

/** Ties a preview to the exact file and the exact staff it was computed against. */
export function fingerprintOf(rows: RosterRow[], current: CurrentStaffMember[]): string {
  const file = rows
    .map(({ name, email, role, managerEmail }) => [email, name, role, managerEmail])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const staff = current
    .map(({ email, name, role, managerEmail, active }) => [email, name, role, managerEmail, active])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return createHash('sha256').update(JSON.stringify({ file, staff })).digest('hex');
}

// ── Database ─────────────────────────────────────────────────────────────────

export async function loadCurrentStaff(sql: postgres.Sql | postgres.TransactionSql) {
  return sql<CurrentStaffMember[]>`
    select u.id, u.name, u.email, u.role, m.email as "managerEmail",
           u.deactivated_at is null as active
    from users u
    left join users m on m.id = u.manager_id
    order by u.email`;
}

interface Checked {
  preview: StaffImportPreview;
  rows: RosterRow[];
  diff: RosterDiff | null;
}

function check(text: string, current: CurrentStaffMember[], importerId: string): Checked {
  const parsed = parseStaffCsv(text);
  if (parsed.fileErrors.length > 0) {
    return { preview: { valid: false, ...parsed }, rows: parsed.rows, diff: null };
  }
  // Every problem at once, so HR fixes the file in one go — not one error per upload.
  const importerEmail = current.find((member) => member.id === importerId)?.email ?? '';
  const validated = validateRoster(parsed.rows, importerEmail, parsed.badRoleEmails);
  const rowErrors = [...parsed.rowErrors, ...validated.rowErrors].sort((a, b) => a.line - b.line);
  const diff = diffRoster(parsed.rows, current);
  const tooMany =
    rowErrors.length === 0
      ? leavingError(diff.leaving.length, current.filter((member) => member.active).length)
      : null;
  const fileErrors = tooMany ? [...validated.fileErrors, tooMany] : validated.fileErrors;
  if (fileErrors.length > 0 || rowErrors.length > 0) {
    return { preview: { valid: false, fileErrors, rowErrors }, rows: parsed.rows, diff: null };
  }
  return {
    rows: parsed.rows,
    diff,
    preview: {
      valid: true,
      added: diff.added.map(({ name, email }) => ({ name, email })),
      updated: diff.updated,
      reactivated: diff.reactivated,
      leaving: diff.leaving,
      unchanged: diff.unchanged,
      fingerprint: fingerprintOf(parsed.rows, current),
    },
  };
}

/** What the file would change. Writes nothing. */
export async function previewStaffImport(
  text: string,
  importerId: string,
  sql: postgres.Sql = getDb(),
): Promise<StaffImportPreview> {
  return check(text, await loadCurrentStaff(sql), importerId).preview;
}

/**
 * Applies the file in one transaction (TASK-020 AC1): new people first, then every manager
 * link, roles and names, returners, leavers (deactivated, sessions revoked — #44), default
 * policies for new people, and a `staff_imports` record. Imports run one at a time; rows
 * that haven't changed aren't touched, so applying the same file twice changes nothing (AC3).
 */
export async function applyStaffImport(
  text: string,
  fingerprint: string,
  importerId: string,
  sql: postgres.Sql = getDb(),
): Promise<StaffImportResult> {
  return sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtextextended('staff-import', 0))`;
    const current = await loadCurrentStaff(tx);
    const { preview, rows, diff } = check(text, current, importerId);
    if (!preview.valid || !diff) {
      throw new AppError('VALIDATION_ERROR', 'The file is no longer valid — preview it again');
    }
    if (preview.fingerprint !== fingerprint) {
      throw new AppError(
        'CONFLICT',
        'The file or the staff list changed since the preview — preview it again',
      );
    }

    const added = diff.added.length
      ? await tx<{ id: string }[]>`
          insert into users (name, email, role)
          select * from unnest(
            ${tx.array(diff.added.map((row) => row.name))}::text[],
            ${tx.array(diff.added.map((row) => row.email))}::text[],
            ${tx.array(diff.added.map((row) => row.role))}::user_role[])
          returning id`
      : [];

    const emails = tx.array(rows.map((row) => row.email));
    await tx`
      update users u
      set name = v.name, role = v.role, deactivated_at = null
      from unnest(
        ${emails}::text[],
        ${tx.array(rows.map((row) => row.name))}::text[],
        ${tx.array(rows.map((row) => row.role))}::user_role[]) as v(email, name, role)
      where u.email = v.email
        and (u.name <> v.name or u.role <> v.role or u.deactivated_at is not null)`;

    await tx`
      update users u
      set manager_id = m.id
      from unnest(
        ${emails}::text[],
        ${tx.array(rows.map((row) => row.managerEmail ?? ''))}::text[]) as v(email, manager_email)
      left join users m on m.email = nullif(v.manager_email, '')
      where u.email = v.email
        and u.manager_id is distinct from m.id`;

    const leaving = diff.leaving.map((person) => person.email);
    if (leaving.length > 0) {
      const leavers = await tx<{ id: string }[]>`
        update users set deactivated_at = now()
        where email = any(${tx.array(leaving)}::text[]) and deactivated_at is null
        returning id`;
      await tx`
        update sessions set revoked_at = now()
        where user_id = any(${tx.array(leavers.map((leaver) => leaver.id))}::uuid[])
          and revoked_at is null`;
    }

    // A leaver whose manager has also left would sit in nobody's queue (managers see only their
    // own reports; HR sees people with no manager): HR reviews their pending requests instead.
    await tx`
      update users u set manager_id = null
      from users m
      where u.manager_id = m.id
        and u.deactivated_at is not null
        and m.deactivated_at is not null`;

    if (added.length > 0) {
      // New people's default rates — recorded like any rate change (TASK-022), by the importer.
      await tx`
        with defaults as (
        insert into leave_policies (user_id, leave_type_id, accrual_per_month)
        select u.id, t.id, d.rate
        from unnest(${tx.array(added.map((row) => row.id))}::uuid[]) as u(id)
        cross join unnest(
          ${tx.array(Object.keys(DEFAULT_POLICIES))}::text[],
          ${tx.array(Object.values(DEFAULT_POLICIES))}::numeric[]) as d(name, rate)
        join leave_types t on t.name = d.name and t.tracks_balance
        on conflict (user_id, leave_type_id) do nothing
        returning user_id, leave_type_id, accrual_per_month
        )
        insert into policy_changes (user_id, leave_type_id, old_rate, new_rate, changed_by, source)
        select user_id, leave_type_id, null, accrual_per_month, ${importerId}, 'import' from defaults`;
    }

    const result: StaffImportResult = {
      added: added.length,
      updated: diff.updated.length,
      reactivated: diff.reactivated.length,
      deactivated: leaving.length,
    };
    await tx`
      insert into staff_imports (imported_by, file_sha256, added, updated, reactivated, deactivated)
      values (${importerId}, ${createHash('sha256').update(text).digest('hex')},
              ${result.added}, ${result.updated}, ${result.reactivated}, ${result.deactivated})`;
    return result;
  });
}
