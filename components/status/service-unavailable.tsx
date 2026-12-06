import { CloudOff } from 'lucide-react';
import { ReloadButton } from '@/components/status/reload-button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';

/**
 * What a page shows while the database can't be reached (TASK-030, #30) — e.g. a paused
 * Supabase project. Needs no session and no data, so it always renders.
 */
export function ServiceUnavailable() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <Card className="w-full max-w-lg">
        <EmptyState
          as="h1"
          icon={CloudOff}
          title="LeaveTrack is temporarily unavailable"
          description="We can’t reach our database right now. Your requests and balances are safe — try again in a minute."
          action={<ReloadButton />}
        />
      </Card>
    </main>
  );
}
