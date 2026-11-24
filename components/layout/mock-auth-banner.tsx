import { FlaskConical } from 'lucide-react';

/** Visible on every page while Day 0 mock auth is active (ADR-LeaveTrack-E001). */
export function MockAuthBanner() {
  return (
    <div
      role="note"
      className="flex items-center justify-center gap-2 bg-info-subtle px-4 py-1.5 text-center text-xs font-medium text-info"
    >
      <FlaskConical aria-hidden className="size-3.5 shrink-0" />
      <span>Demo sign-in — not real authentication. Data shown is sample data.</span>
    </div>
  );
}
