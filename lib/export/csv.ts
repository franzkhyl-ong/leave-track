/**
 * CSV for spreadsheets (TASK-037): RFC 4180 quoting, a UTF-8 byte-order mark so Excel reads
 * names like "Peña" correctly, CRLF line ends — and no formulas. A cell that starts with = + - @
 * or a tab or carriage return is something Excel or Sheets may run as a formula (CSV injection,
 * OWASP), and staff names come from HR's import, so such a cell gets a leading apostrophe
 * (backlog #49). The apostrophe is visible in the spreadsheet — a deliberate trade: a name that
 * really starts with "-" or "=" reads "'-…" rather than running as a formula.
 */

/** Makes Excel read the file as UTF-8. */
export const CSV_BOM = '﻿';

const FORMULA_START = /^[=+\-@\t\r]/;

/** One field: empty for null, defused if formula-like, always quoted (quotes doubled). */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '""';
  const text = String(value);
  const safe = FORMULA_START.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

/** One record, ending with CRLF. */
export function csvRow(values: readonly (string | number | null | undefined)[]): string {
  return `${values.map(csvCell).join(',')}\r\n`;
}
