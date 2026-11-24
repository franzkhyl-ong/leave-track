'use client';

import { GeistSans } from 'geist/font/sans';
import './globals.css';

/** Last-resort boundary when the root layout itself fails. */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en" className={GeistSans.variable}>
      <body className="flex min-h-dvh items-center justify-center px-4">
        <main className="max-w-md text-center">
          <h1 className="text-xl font-semibold text-fg">LeaveTrack is having trouble</h1>
          <p className="mt-2 text-sm text-fg-muted">Please try again in a moment.</p>
          <button
            type="button"
            onClick={() => retry()}
            className="mt-6 inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-fg hover:bg-primary-hover"
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
