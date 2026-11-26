import { type ReactNode } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { requireSession } from '@/lib/auth/session';
import { loadOrError } from '@/lib/data/load';
import { countPendingApprovals } from '@/lib/data/team';

export default async function AuthenticatedLayout({ children }: { children: ReactNode }) {
  const session = await requireSession();
  // The badge wraps every page: if the count fails (no database, DB down), show no badge —
  // never let it take the page down.
  const pendingApprovals =
    session.role === 'employee'
      ? 0
      : ((
          await loadOrError(
            () => countPendingApprovals({ id: session.user.id, role: session.role }),
            'approval count',
          )
        ).data ?? 0);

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
