'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  activeHrefFor,
  NAV_GROUP_LABELS,
  navItemsFor,
  type NavItem,
} from '@/components/layout/nav-items';
import { type Role } from '@/lib/types/domain';
import { cn } from '@/lib/utils/cn';

interface NavListProps {
  role: Role;
  pendingApprovals?: number;
  onNavigate?: () => void;
}

/** Grouped vertical navigation — shared by the desktop sidebar and the mobile drawer. */
export function NavList({ role, pendingApprovals = 0, onNavigate }: NavListProps) {
  const pathname = usePathname();
  const items = navItemsFor(role);
  const activeHref = activeHrefFor(pathname, items);
  const groups = (Object.keys(NAV_GROUP_LABELS) as NavItem['group'][])
    .map((group) => ({ group, items: items.filter((item) => item.group === group) }))
    .filter((entry) => entry.items.length > 0);

  return (
    <div className="flex flex-col gap-6">
      {groups.map(({ group, items: groupItems }) => (
        <div key={group}>
          <p className="px-3 pb-1.5 text-xs font-semibold tracking-wide text-fg-muted uppercase">
            {NAV_GROUP_LABELS[group]}
          </p>
          <ul className="flex flex-col gap-0.5">
            {groupItems.map((item) => {
              const active = item.href === activeHref;
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? 'page' : undefined}
                    className={cn(
                      'flex h-10 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors',
                      active
                        ? 'bg-primary-subtle text-primary'
                        : 'text-fg-muted hover:bg-surface-muted hover:text-fg',
                    )}
                  >
                    <Icon aria-hidden className="size-5 shrink-0" />
                    <span className="flex-1">{item.label}</span>
                    {item.href === '/approvals' && pendingApprovals > 0 ? (
                      <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-fg tabular-nums">
                        {pendingApprovals}
                        <span className="sr-only"> pending</span>
                      </span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
