import { CalendarClock, Hourglass } from 'lucide-react';
import { type TeamSummary } from '@/lib/data/team';

/**
 * What needs attention among the open approvals (TASK-043): the same rules as the cards' badges
 * (lib/utils/urgency), counted in SQL. Icon and words; nothing when there is nothing.
 */
export function AttentionLines({
  summary,
}: {
  summary: Pick<TeamSummary, 'waitingCount' | 'soonCount'>;
}) {
  const lines = [
    summary.waitingCount > 0
      ? { icon: Hourglass, text: `${summary.waitingCount} waiting 3+ days` }
      : null,
    summary.soonCount > 0
      ? {
          icon: CalendarClock,
          // Includes requests already started — "by tomorrow" is true of both (code review).
          text: `${summary.soonCount} ${summary.soonCount === 1 ? 'starts' : 'start'} by tomorrow`,
        }
      : null,
  ].filter((line) => line !== null);
  if (lines.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-col gap-1 text-sm font-medium text-fg">
      {lines.map(({ icon: Icon, text }) => (
        <li key={text} className="flex items-center gap-1.5">
          <Icon aria-hidden className="size-4 shrink-0 text-pending" />
          {text}
        </li>
      ))}
    </ul>
  );
}
