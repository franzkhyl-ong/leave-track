'use client';

import { Menu } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { NAV_DRAWER_ID, useNavDrawer } from '@/components/layout/nav-drawer';
import {
  activeHrefFor,
  BOTTOM_NAV_SLOTS,
  NEW_REQUEST_HREF,
  navItemsFor,
} from '@/components/layout/nav-items';
import { type Role } from '@/lib/types/domain';
import { cn } from '@/lib/utils/cn';

interface BottomNavProps {
  role: Role;
  pendingApprovals: number;
}

const TAB_CLASS =
  'relative flex flex-1 flex-col items-center justify-center gap-1 rounded-md text-[11px] leading-none font-medium transition-colors';

/** Thumb-reachable tab bar for mobile/tablet (<1024px) — ~30% of staff are mobile-only (BR-05). */
export function BottomNav({ role, pendingApprovals }: BottomNavProps) {
  const pathname = usePathname();
  const tabs = navItemsFor(role).filter((item) => item.tab);
  const activeHref = activeHrefFor(pathname, tabs);
  const { open: drawerOpen, setOpen: setDrawerOpen } = useNavDrawer();
  // Keep "New" centred: fill the remaining slot with a Menu tab (employees have 4 tabs).
  const showMenu = tabs.length < BOTTOM_NAV_SLOTS;

  return (
    <nav
      aria-label="Quick"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
    >
      <ul className="mx-auto flex h-16 max-w-xl items-stretch justify-around px-1">
        {tabs.map((item) => {
          const active = item.href === activeHref;
          const Icon = item.icon;
          const isNew = item.href === NEW_REQUEST_HREF;
          return (
            <li key={item.href} className="flex flex-1">
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(TAB_CLASS, active ? 'text-primary' : 'text-fg-muted hover:text-fg')}
              >
                {isNew ? (
                  <span className="-mt-5 flex size-11 items-center justify-center rounded-full bg-primary text-primary-fg shadow-md">
                    <Icon aria-hidden className="size-5" />
                  </span>
                ) : (
                  <Icon aria-hidden className="size-5" />
                )}
                <span className={cn(isNew && 'sr-only sm:not-sr-only')}>
                  {isNew ? 'New' : item.label.replace('My requests', 'Requests')}
                </span>
                {item.href === '/approvals' && pendingApprovals > 0 ? (
                  <span className="absolute top-1.5 left-1/2 ml-1.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-semibold text-primary-fg tabular-nums">
                    {pendingApprovals}
                    <span className="sr-only"> pending</span>
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
        {showMenu ? (
          <li className="flex flex-1">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-haspopup="dialog"
              aria-controls={NAV_DRAWER_ID}
              aria-expanded={drawerOpen}
              className={cn(TAB_CLASS, 'text-fg-muted hover:text-fg')}
            >
              <Menu aria-hidden className="size-5" />
              <span>Menu</span>
            </button>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}
