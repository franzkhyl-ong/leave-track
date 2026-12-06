'use client';

import { RotateCcw, TriangleAlert } from 'lucide-react';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { reportBrowserError } from '@/lib/monitoring/browser';

export default function ErrorBoundary({ error, retry }: { error: unknown; retry: () => void }) {
  // A render error caught here never reaches window's 'error' event: report it (TASK-032).
  useEffect(() => reportBrowserError(error, 'boundary'), [error]);
  const digest =
    error instanceof Error && 'digest' in error && typeof error.digest === 'string'
      ? error.digest
      : undefined;

  return (
    <div className="flex min-h-[60dvh] items-center justify-center px-4">
      <Card className="w-full max-w-lg">
        <EmptyState
          as="h1"
          icon={TriangleAlert}
          title="Something went wrong"
          description={
            <>
              We couldn’t load this page. Try again, and contact support if it keeps happening.
              {digest ? (
                <span className="mt-2 block font-mono text-xs">Reference: {digest}</span>
              ) : null}
            </>
          }
          action={
            <Button onClick={() => retry()} leftIcon={<RotateCcw aria-hidden />}>
              Try again
            </Button>
          }
        />
      </Card>
    </div>
  );
}
