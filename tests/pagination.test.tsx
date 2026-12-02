import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Pager } from '@/components/ui/pager';
import {
  cursorSchema,
  decodeCursor,
  encodeCursor,
  pageSizeSchema,
  toPage,
} from '@/lib/validation/pagination';

/** Keyset paging (TASK-024, #22): the cursor, the page split and the pager links. */

const CURSOR = { at: '2026-10-08T07:55:00.123456Z', id: '0b5c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3' };

describe('cursors', () => {
  it('round-trip, microseconds kept, as URL-safe text', () => {
    const text = encodeCursor(CURSOR);
    expect(text).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(text)).toEqual(CURSOR);
    expect(cursorSchema.parse(text)).toEqual(CURSOR);
  });

  it.each([
    ['empty', ''],
    ['not base64url', 'abc+/='],
    ['too long', 'A'.repeat(201)],
    ['no separator', Buffer.from('2026-10-08T07:55:00.123456Z').toString('base64url')],
    ['milliseconds only', encodeCursor({ ...CURSOR, at: '2026-10-08T07:55:00.123Z' })],
    ['not a date', encodeCursor({ ...CURSOR, at: '2026-13-45T99:99:99.000000Z' })],
    ['not a uuid', encodeCursor({ ...CURSOR, id: "x' or 1=1 --" })],
    // Date.parse rolls these over; Postgres rejects them — they must be a 400, not a 500.
    ['30 February', encodeCursor({ ...CURSOR, at: '2026-02-30T00:00:00.123456Z' })],
    ['31 April', encodeCursor({ ...CURSOR, at: '2026-04-31T00:00:00.123456Z' })],
    ['24:00', encodeCursor({ ...CURSOR, at: '2026-04-01T24:00:00.000000Z' })],
    ['year 0000', encodeCursor({ ...CURSOR, at: '0000-01-01T00:00:00.000000Z' })],
    ['an extra part', Buffer.from(`${CURSOR.at}|${CURSOR.id}|x`).toString('base64url')],
  ])('refuses %s', (_, text) => {
    expect(decodeCursor(text)).toBeNull();
    const parsed = cursorSchema.safeParse(text);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toMatch(/out of date/);
  });
});

describe('page sizes', () => {
  it('default, coerce and bound', () => {
    const schema = pageSizeSchema(20);
    expect(schema.parse(undefined)).toBe(20);
    expect(schema.parse('5')).toBe(5);
    for (const bad of ['0', '101', '2.5', 'ten']) expect(schema.safeParse(bad).success).toBe(false);
  });
});

describe('toPage', () => {
  const rows = [1, 2, 3].map((n) => ({ n, at: CURSOR.at, id: CURSOR.id.replace('a', String(n)) }));

  it('uses the extra row only to know there is more', () => {
    const page = toPage(
      rows,
      2,
      (row) => row.n,
      (row) => ({ at: row.at, id: row.id }),
    );
    expect(page.items).toEqual([1, 2]);
    expect(decodeCursor(page.nextCursor!)?.id).toBe(rows[1]!.id); // the last row shown
  });

  it('has no next page when everything fits', () => {
    expect(
      toPage(
        rows,
        3,
        (row) => row.n,
        (row) => row,
      ).nextCursor,
    ).toBeNull();
    expect(
      toPage(
        [],
        3,
        (row) => row,
        () => CURSOR,
      ),
    ).toEqual({ items: [], nextCursor: null });
  });
});

describe('Pager', () => {
  it('renders nothing on a single page', () => {
    const { container } = render(<Pager of="requests" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('links to older requests from the first page', () => {
    render(<Pager of="requests" olderHref="/requests?cursor=abc" />);
    expect(screen.getByRole('navigation', { name: 'Pages of requests' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Older requests/ })).toHaveAttribute(
      'href',
      '/requests?cursor=abc',
    );
    expect(screen.queryByRole('link', { name: /Newest/ })).toBeNull();
  });

  it('links back to the newest page from a later one', () => {
    render(<Pager of="records" newestHref="/audit?userId=x" />);
    expect(screen.getByRole('link', { name: /Newest/ })).toHaveAttribute('href', '/audit?userId=x');
    expect(screen.queryByRole('link', { name: /Older/ })).toBeNull();
  });
});
