import { ArrowLeft, ArrowRight } from 'lucide-react';
import { ButtonLink } from '@/components/ui/button';
import { cn } from '@/lib/utils/cn';

/**
 * "← Newest · Older →" links under a paged list (TASK-024). Plain links, so paging works without
 * JavaScript and the URL can be shared or reloaded. Keyset pages only go forward (older), so the
 * way back is to the newest page. Renders nothing when there is only one page.
 */
export interface PagerProps {
  /** The first (newest) page — when this isn't it. */
  newestHref?: string | null;
  /** The next (older) page — when there is one. */
  olderHref?: string | null;
  /** What the pages are of, for the nav's accessible name, e.g. "requests". */
  of: string;
  className?: string;
}

export function Pager({ newestHref, olderHref, of, className }: PagerProps) {
  if (!newestHref && !olderHref) return null;
  return (
    <nav
      aria-label={`Pages of ${of}`}
      className={cn('flex items-center justify-between gap-3 px-4 py-3 md:px-6', className)}
    >
      {newestHref ? (
        <ButtonLink href={newestHref} variant="ghost" leftIcon={<ArrowLeft aria-hidden />}>
          Newest
        </ButtonLink>
      ) : (
        <span />
      )}
      {olderHref ? (
        <ButtonLink href={olderHref} variant="secondary">
          Older {of}
          <ArrowRight aria-hidden />
        </ButtonLink>
      ) : null}
    </nav>
  );
}
