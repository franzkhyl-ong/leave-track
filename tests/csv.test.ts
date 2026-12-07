// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CSV_BOM, csvCell, csvRow } from '@/lib/export/csv';
import { formatISOInAppZone } from '@/lib/utils/dates';

/** TASK-037 — CSV that spreadsheets read correctly and never run (backlog #49). */

describe('csvCell (AC2, #49)', () => {
  it.each([
    [
      '=HYPERLINK("https://evil.example","Click")',
      `"'=HYPERLINK(""https://evil.example"",""Click"")"`,
    ],
    ['+1+1', `"'+1+1"`],
    ['-2+3', `"'-2+3"`],
    ['@SUM(A1:A9)', `"'@SUM(A1:A9)"`],
    ['\t=1+1', `"'\t=1+1"`],
    ['\r=1+1', `"'\r=1+1"`],
  ])('defuses a formula-like cell: %j', (value, expected) => {
    expect(csvCell(value)).toBe(expected);
  });

  it.each([
    ['Maya Santos', '"Maya Santos"'],
    ['Peña, Ana', '"Peña, Ana"'],
    ['She said "hi"', '"She said ""hi"""'],
    ['two\nlines', '"two\nlines"'],
    ['a-b', '"a-b"'], // a dash later in the text is fine
    ['', '""'],
  ])('quotes every field per RFC 4180: %j', (value, expected) => {
    expect(csvCell(value)).toBe(expected);
  });

  it('writes null and numbers plainly', () => {
    expect(csvCell(null)).toBe('""');
    expect(csvCell(undefined)).toBe('""');
    expect(csvCell(12)).toBe('"12"');
  });
});

describe('csvRow and the BOM (AC3)', () => {
  it('joins with commas and ends each record with CRLF', () => {
    expect(csvRow(['a', null, '=x'])).toBe(`"a","","'=x"\r\n`);
  });

  it('starts files with the UTF-8 byte-order mark', () => {
    expect(CSV_BOM).toBe('﻿');
    expect(new TextEncoder().encode(CSV_BOM)).toEqual(new Uint8Array([0xef, 0xbb, 0xbf]));
  });
});

describe('formatISOInAppZone (AC3, TASK-038)', () => {
  it('writes a moment as ISO 8601 in Philippine time with its offset', () => {
    expect(formatISOInAppZone('2026-11-25T23:30:00Z')).toBe('2026-11-26T07:30:00+08:00');
    expect(formatISOInAppZone('2026-12-31T16:00:00.000Z')).toBe('2027-01-01T00:00:00+08:00');
    expect(formatISOInAppZone('2026-06-01T03:04:05.678Z')).toBe('2026-06-01T11:04:05+08:00');
  });
});
