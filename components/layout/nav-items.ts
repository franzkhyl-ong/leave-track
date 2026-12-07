import {
  CalendarCheck,
  CalendarDays,
  ClipboardCheck,
  FileClock,
  House,
  ListChecks,
  Plus,
  SlidersHorizontal,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { type Role } from '@/lib/types/domain';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  group: 'me' | 'team' | 'admin';
  /** Roles that see this item. Must agree with ROUTE_ROLES in lib/auth/access.ts. */
  roles: readonly Role[];
  /** Shown in the mobile bottom tab bar. */
  tab?: boolean;
}

const ALL: readonly Role[] = ['employee', 'manager', 'hr_admin'];

export const NAV_ITEMS: readonly NavItem[] = [
  { href: '/dashboard', label: 'Home', icon: House, group: 'me', roles: ALL, tab: true },
  { href: '/requests', label: 'My requests', icon: ListChecks, group: 'me', roles: ALL, tab: true },
  { href: '/requests/new', label: 'Request leave', icon: Plus, group: 'me', roles: ALL, tab: true },
  { href: '/balance', label: 'Balance', icon: Wallet, group: 'me', roles: ALL, tab: true },
  // Everyone's own leave; managers also get their team's tab (TASK-039). Not a bottom tab — a
  // manager's five are full — so it's in the sidebar and the menu.
  { href: '/calendar', label: 'Calendar', icon: CalendarDays, group: 'me', roles: ALL },
  {
    href: '/approvals',
    label: 'Approvals',
    icon: ClipboardCheck,
    group: 'team',
    roles: ['manager', 'hr_admin'],
    tab: true,
  },
  { href: '/audit', label: 'Audit report', icon: FileClock, group: 'admin', roles: ['hr_admin'] },
  {
    href: '/policies',
    label: 'Leave policies',
    icon: SlidersHorizontal,
    group: 'admin',
    roles: ['hr_admin'],
  },
  { href: '/staff', label: 'Staff', icon: Users, group: 'admin', roles: ['hr_admin'] },
];

export const NAV_GROUP_LABELS: Record<NavItem['group'], string> = {
  me: 'My leave',
  team: 'My team',
  admin: 'Administration',
};

export const NEW_REQUEST_HREF = '/requests/new';
/**
 * The mobile tab bar always has this many slots, so the raised "New" tab sits in the middle.
 * Roles with fewer tabs (employees) fill the last slot with a "Menu" tab that opens the drawer.
 */
export const BOTTOM_NAV_SLOTS = 5;
export const BRAND_ICON: LucideIcon = CalendarCheck;

export function navItemsFor(role: Role): NavItem[] {
  return NAV_ITEMS.filter((item) => item.roles.includes(role));
}

/** Longest matching href wins, so /requests/new doesn't also light up /requests. */
export function activeHrefFor(pathname: string, items: readonly NavItem[]): string | undefined {
  return items
    .filter((item) => pathname === item.href || pathname.startsWith(`${item.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
}
