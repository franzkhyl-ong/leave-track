import { Logo } from '@/components/layout/logo';
import { NavList } from '@/components/layout/nav-list';
import { ThemeToggle } from '@/components/layout/theme-toggle';
import { UserMenu } from '@/components/layout/user-menu';
import { type Theme } from '@/lib/theme';
import { type User } from '@/lib/types/domain';

interface SidebarProps {
  user: User;
  pendingApprovals: number;
  theme: Theme;
}

/** Desktop navigation (≥1024px). */
export function Sidebar({ user, pendingApprovals, theme }: SidebarProps) {
  return (
    <aside className="sticky top-0 hidden h-dvh w-sidebar shrink-0 flex-col border-r border-border bg-surface lg:flex">
      <div className="flex h-16 items-center px-5">
        <Logo />
      </div>
      <nav aria-label="Main" className="flex-1 overflow-y-auto px-3 py-4">
        <NavList role={user.role} pendingApprovals={pendingApprovals} />
      </nav>
      <div className="flex flex-col gap-3 border-t border-border p-4">
        <ThemeToggle current={theme} id="theme-sidebar" />
        <UserMenu name={user.name} email={user.email} role={user.role} />
      </div>
    </aside>
  );
}
