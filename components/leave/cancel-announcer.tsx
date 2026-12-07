'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert } from '@/components/ui/alert';

/**
 * Says "Request cancelled" and takes keyboard focus once a cancel succeeds (TASK-036, #66). The
 * row's Cancel button — where focus was — is gone after the page refreshes, so without this a
 * keyboard or screen-reader user lands at the top of the page with no word of what happened. This
 * sits above the list, outside the rows, so it survives the refresh.
 */

type Announce = (message: string) => void;

const AnnounceContext = createContext<Announce | null>(null);

/** null outside a CancelAnnouncer (the dashboard has no Cancel). */
export function useAnnounceCancel(): Announce | null {
  return useContext(AnnounceContext);
}

export function CancelAnnouncer({ children }: { children: ReactNode }) {
  const [announcement, setAnnouncement] = useState<{ message: string; n: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  // After the dialog has handed focus back to a button that is about to disappear.
  useEffect(() => {
    if (announcement) ref.current?.focus();
  }, [announcement]);

  return (
    <AnnounceContext.Provider
      value={(message) => setAnnouncement((last) => ({ message, n: (last?.n ?? 0) + 1 }))}
    >
      <div ref={ref} tabIndex={-1} className="mb-4 rounded-md empty:hidden">
        {announcement ? (
          <Alert key={announcement.n} variant="success">
            {announcement.message}
          </Alert>
        ) : null}
      </div>
      {children}
    </AnnounceContext.Provider>
  );
}
