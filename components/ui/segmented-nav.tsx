import Link from 'next/link';
import { cn } from '@/lib/utils/cn';

export interface SegmentedNavItem {
  href: string;
  label: string;
  count?: number;
}

interface SegmentedNavProps {
  label: string;
  items: SegmentedNavItem[];
  activeHref: string;
  className?: string;
}

/** Phones: up to 3 tabs share one row; 4 or more wrap into two columns. */
const PHONE_COLUMNS: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
};

/**
 * Link-based filter tabs (URL is the state — works without JS, shareable). On phones they fill
 * the width as an equal grid, so every tab is visible without scrolling sideways (TASK-026);
 * from `sm` up, one row sized to its labels.
 */
export function SegmentedNav({ label, items, activeHref, className }: SegmentedNavProps) {
  return (
    <nav aria-label={label} className={cn('max-w-full', className)}>
      <ul
        className={cn(
          'grid gap-1 rounded-md border border-border bg-surface-muted p-1 sm:inline-flex',
          PHONE_COLUMNS[items.length] ?? 'grid-cols-2',
        )}
      >
        {items.map((item) => {
          const active = item.href === activeHref;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex h-10 items-center justify-center gap-1.5 rounded-sm px-3 text-sm font-medium whitespace-nowrap transition-colors sm:inline-flex lg:h-8',
                  active
                    ? 'bg-surface text-fg shadow-xs'
                    : 'text-fg-muted hover:bg-surface/60 hover:text-fg',
                )}
              >
                {item.label}
                {item.count !== undefined ? (
                  <span
                    className={cn(
                      'rounded-full px-1.5 text-xs tabular-nums',
                      active ? 'bg-primary-subtle text-primary' : 'bg-border text-fg',
                    )}
                  >
                    {item.count}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
