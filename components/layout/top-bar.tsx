'use client';

import { Menu, X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { Logo } from '@/components/layout/logo';
import { NAV_DRAWER_ID, useNavDrawer } from '@/components/layout/nav-drawer';
import { NavList } from '@/components/layout/nav-list';
import { Avatar } from '@/components/ui/avatar';
import { IconButton } from '@/components/ui/icon-button';
import { type Role } from '@/lib/types/domain';

interface TopBarProps {
  role: Role;
  userName: string;
  pendingApprovals: number;
  /** Server-rendered account block (UserMenu) shown at the bottom of the drawer. */
  account: ReactNode;
}

/** Mobile/tablet header (<1024px) with a slide-over navigation drawer. */
export function TopBar({ role, userName, pendingApprovals, account }: TopBarProps) {
  const { open, setOpen } = useNavDrawer();
  const drawerRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const drawer = drawerRef.current;
    if (!drawer) return;
    if (open && !drawer.open) drawer.showModal();
    if (!open && drawer.open) drawer.close();
  }, [open]);

  // From `lg` this header — drawer included — is display:none, but a modal shown with
  // showModal() keeps the rest of the page inert. Close it when the screen widens (a tablet
  // rotating, a window resized), or the page would be stuck with nothing on screen to close it.
  useEffect(() => {
    if (!open) return;
    const desktop = window.matchMedia('(min-width: 64rem)');
    const closeOnDesktop = () => {
      if (desktop.matches) setOpen(false);
    };
    desktop.addEventListener('change', closeOnDesktop);
    return () => desktop.removeEventListener('change', closeOnDesktop);
  }, [open, setOpen]);

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-surface/95 backdrop-blur lg:hidden">
      <div className="flex h-14 items-center justify-between gap-3 px-2 sm:px-4">
        <div className="flex items-center gap-1">
          <IconButton
            label="Open navigation"
            icon={<Menu aria-hidden />}
            onClick={() => setOpen(true)}
            aria-expanded={open}
            aria-controls={NAV_DRAWER_ID}
          />
          <Logo />
        </div>
        <Avatar name={userName} size="sm" className="mr-2" />
      </div>

      <dialog
        id={NAV_DRAWER_ID}
        ref={drawerRef}
        aria-label="Navigation"
        onClose={() => setOpen(false)}
        onClick={(event) => {
          if (event.target === event.currentTarget) setOpen(false);
        }}
        className="m-0 h-dvh max-h-dvh w-[min(20rem,85vw)] max-w-none border-r border-border bg-surface p-0 text-fg shadow-lg open:flex open:animate-sheet-in open:flex-col"
      >
        <div className="flex h-14 items-center justify-between border-b border-border px-4">
          <Logo />
          <IconButton
            label="Close navigation"
            icon={<X aria-hidden />}
            onClick={() => setOpen(false)}
          />
        </div>
        <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 py-4">
          <NavList
            role={role}
            pendingApprovals={pendingApprovals}
            onNavigate={() => setOpen(false)}
          />
        </nav>
        <div className="border-t border-border p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {account}
        </div>
      </dialog>
    </header>
  );
}
