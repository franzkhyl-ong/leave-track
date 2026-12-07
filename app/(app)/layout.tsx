import { type ReactNode } from 'react';
import { AppShell } from '@/components/layout/app-shell';
import { ServiceUnavailable } from '@/components/status/service-unavailable';
import { requireSession, type Session } from '@/lib/auth/session';
import { DatabaseUnavailableError } from '@/lib/db/availability';
import { loadOrError } from '@/lib/data/load';
import { countApprovalsWaiting } from '@/lib/data/approvals-waiting';
import { captureError } from '@/lib/monitoring/sentry';
import { getTheme } from '@/lib/theme';

export default async function AuthenticatedLayout({ children }: { children: ReactNode }) {
  let session: Session;
  try {
    session = await requireSession();
  } catch (error) {
    // The database went down after the proxy let this request through (TASK-030): say so,
    // instead of the generic error page. One report per outage (per instance), wherever it's seen.
    if (!(error instanceof DatabaseUnavailableError)) throw error;
    await captureError(error, { source: 'render', tags: { what: 'session' } });
    return <ServiceUnavailable />;
  }
  // The badge wraps every page: if the count fails (no database, DB down), show no badge —
  // never let it take the page down.
  const pendingApprovals =
    session.role === 'employee'
      ? 0
      : ((
          await loadOrError(
            // Leave requests and CTO claims (TASK-047): both wait in Approvals.
            () => countApprovalsWaiting({ id: session.user.id, role: session.role }),
            'your approval count',
          )
        ).data ?? 0);

  return (
    <AppShell user={session.user} pendingApprovals={pendingApprovals} theme={await getTheme()}>
      {children}
    </AppShell>
  );
}
