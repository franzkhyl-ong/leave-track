import { type ReactNode } from 'react';
import { BottomNav } from '@/components/layout/bottom-nav';
import { NavDrawerProvider } from '@/components/layout/nav-drawer';
import { Sidebar } from '@/components/layout/sidebar';
import { ThemeToggle } from '@/components/layout/theme-toggle';
import { TopBar } from '@/components/layout/top-bar';
import { UserMenu } from '@/components/layout/user-menu';
import { type Theme } from '@/lib/theme';
import { type User } from '@/lib/types/domain';

interface AppShellProps {
  user: User;
  pendingApprovals: number;
  theme: Theme;
  children: ReactNode;
}

export function AppShell({ user, pendingApprovals, theme, children }: AppShellProps) {
  return (
    <NavDrawerProvider>
      <div className="flex min-h-dvh flex-col">
        <a
          href="#main"
          className="sr-only z-50 rounded-md bg-surface px-4 py-2 text-sm font-medium text-fg shadow-md focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
        >
          Skip to content
        </a>
        <div className="flex flex-1">
          <Sidebar user={user} pendingApprovals={pendingApprovals} theme={theme} />
          <div className="flex min-w-0 flex-1 flex-col">
            <TopBar
              role={user.role}
              userName={user.name}
              pendingApprovals={pendingApprovals}
              account={
                <div className="flex flex-col gap-4">
                  <ThemeToggle current={theme} id="theme-drawer" withLabels />
                  <UserMenu name={user.name} email={user.email} role={user.role} />
                </div>
              }
            />
            <main
              id="main"
              tabIndex={-1}
              className="mx-auto w-full max-w-content flex-1 px-4 pt-6 pb-28 focus:outline-none md:px-6 lg:px-8 lg:pt-8 lg:pb-12"
            >
              {children}
            </main>
          </div>
        </div>
        <BottomNav role={user.role} pendingApprovals={pendingApprovals} />
      </div>
    </NavDrawerProvider>
  );
}
