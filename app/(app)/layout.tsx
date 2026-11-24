import { type ReactNode } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { requireSession } from '@/lib/auth/session';
import { getTeamRequests } from '@/lib/mock';

export default async function AuthenticatedLayout({ children }: { children: ReactNode }) {
  const session = await requireSession();
  const pendingApprovals =
    session.role === 'manager' ? getTeamRequests(session.user.id, 'pending').length : 0;

  return (
    <AppShell
      user={session.user}
      isMockSession={session.isMock}
      pendingApprovals={pendingApprovals}
    >
      {children}
    </AppShell>
  );
}
