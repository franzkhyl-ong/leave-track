import { cn } from '@/lib/utils/cn';

type LeaveTypeTone = 'vacation' | 'sick' | 'unpaid' | 'other';

const TONE_DOT: Record<LeaveTypeTone, string> = {
  vacation: 'bg-type-vacation',
  sick: 'bg-type-sick',
  unpaid: 'bg-type-unpaid',
  other: 'bg-border-strong',
};

export const TONE_BORDER: Record<LeaveTypeTone, string> = {
  vacation: 'border-t-type-vacation',
  sick: 'border-t-type-sick',
  unpaid: 'border-t-type-unpaid',
  other: 'border-t-border-strong',
};

/** Maps a leave type's name to its accent color. Unknown types fall back to neutral. */
export function leaveTypeTone(name: string): LeaveTypeTone {
  const key = name.trim().toLowerCase();
  return key === 'vacation' || key === 'sick' || key === 'unpaid' ? key : 'other';
}

export function LeaveTypeTag({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2 text-sm text-fg', className)}>
      <span
        aria-hidden
        className={cn('size-2 shrink-0 rounded-full', TONE_DOT[leaveTypeTone(name)])}
      />
      {name}
    </span>
  );
}
