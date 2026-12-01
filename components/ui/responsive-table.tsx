import { type ReactNode } from 'react';
import { cn } from '@/lib/utils/cn';

export interface Column<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  className?: string;
  /** Rendered as the card title on mobile instead of a label/value pair. */
  primary?: boolean;
  /** Hide this column in the stacked mobile card. */
  hideOnMobile?: boolean;
  align?: 'left' | 'right';
}

interface ResponsiveTableProps<T> {
  caption: string;
  columns: Column<T>[];
  rows: T[];
  getRowKey: (row: T) => string;
  className?: string;
}

/**
 * A real <table> from md (768px) up; stacked cards below, so no horizontal
 * page scroll on mobile (US-06). Only one variant is displayed at a time.
 */
export function ResponsiveTable<T>({
  caption,
  columns,
  rows,
  getRowKey,
  className,
}: ResponsiveTableProps<T>) {
  const primary = columns.find((column) => column.primary);
  const secondary = columns.filter((column) => !column.primary && !column.hideOnMobile);

  return (
    <div className={className}>
      {/* A table too wide for its card scrolls inside it — never the page (AGENTS.md, US-06).
          Focusable and named, so keyboard users can scroll it too (axe: scrollable-region-focusable). */}
      <div
        role="region"
        aria-label={caption}
        tabIndex={0}
        className="hidden overflow-x-auto rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring md:block"
      >
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr className="border-b border-border bg-surface-muted">
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={cn(
                    'px-4 py-2.5 text-xs font-semibold tracking-wide text-fg-muted uppercase first:pl-6 last:pr-6',
                    column.align === 'right' && 'text-right',
                    column.className,
                  )}
                >
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={getRowKey(row)}
                className="border-b border-border transition-colors last:border-b-0 hover:bg-surface-muted/60"
              >
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={cn(
                      'px-4 py-3 align-middle text-fg first:pl-6 last:pr-6',
                      column.align === 'right' && 'text-right',
                      column.className,
                    )}
                  >
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="divide-y divide-border md:hidden" aria-label={caption}>
        {rows.map((row) => (
          <li key={getRowKey(row)} className="px-4 py-3.5">
            {primary ? <div className="mb-2 font-medium text-fg">{primary.cell(row)}</div> : null}
            <dl className="grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
              {secondary.map((column) => (
                <div key={column.key} className="contents">
                  <dt className="text-fg-muted">{column.header}</dt>
                  <dd className="min-w-0 text-right text-fg">{column.cell(row)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}
