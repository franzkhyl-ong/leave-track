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

/** Link-based filter tabs (URL is the state — works without JS, shareable). */
export function SegmentedNav({ label, items, activeHref, className }: SegmentedNavProps) {
  return (
    <nav aria-label={label} className={cn('max-w-full overflow-x-auto', className)}>
      <ul className="inline-flex gap-1 rounded-md border border-border bg-surface-muted p-1">
        {items.map((item) => {
          const active = item.href === activeHref;
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'inline-flex h-10 items-center gap-1.5 rounded-sm px-3 text-sm font-medium whitespace-nowrap transition-colors lg:h-8',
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
