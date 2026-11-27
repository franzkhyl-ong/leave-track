'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

/**
 * Open/closed state of the mobile navigation drawer (<1024px). The TopBar owns the drawer
 * itself; the BottomNav's "Menu" tab opens it too, so the state lives here.
 */
interface NavDrawerState {
  open: boolean;
  setOpen: (open: boolean) => void;
}

const NavDrawerContext = createContext<NavDrawerState | null>(null);

export const NAV_DRAWER_ID = 'nav-drawer';

export function NavDrawerProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const value = useMemo(() => ({ open, setOpen }), [open]);
  return <NavDrawerContext.Provider value={value}>{children}</NavDrawerContext.Provider>;
}

export function useNavDrawer(): NavDrawerState {
  const state = useContext(NavDrawerContext);
  if (!state) throw new Error('useNavDrawer must be used inside <NavDrawerProvider>');
  return state;
}
