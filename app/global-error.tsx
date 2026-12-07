'use client';

import { GeistSans } from 'geist/font/sans';
import { useEffect } from 'react';
import { reportBrowserError } from '@/lib/monitoring/browser';
import './globals.css';

/**
 * Last-resort boundary when the root layout itself fails. Reports the error (TASK-032). It
 * replaces the root layout and can't read the theme cookie, so it follows the device (TASK-034).
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => reportBrowserError(error, 'boundary'), [error]);
  return (
    <html lang="en" className={GeistSans.variable} data-theme="system">
      <body className="flex min-h-dvh items-center justify-center px-4">
        <main className="max-w-md text-center">
          <h1 className="text-xl font-semibold text-fg">LeaveTrack is having trouble</h1>
          <p className="mt-2 text-sm text-fg-muted">Please try again in a moment.</p>
          <button
            type="button"
            onClick={() => retry()}
            className="mt-6 inline-flex h-10 items-center rounded-md bg-action px-4 text-sm font-medium text-action-fg hover:bg-action-hover"
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
