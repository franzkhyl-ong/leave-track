import { Monitor, Moon, Sun } from 'lucide-react';
import { setTheme } from '@/components/layout/theme-actions';
import { ThemeOption } from '@/components/layout/theme-option';
import { type Theme } from '@/lib/theme';
import { cn } from '@/lib/utils/cn';

const OPTIONS = [
  { value: 'light', label: 'Light', shortLabel: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', shortLabel: 'Dark', Icon: Moon },
  { value: 'system', label: 'Match my device', shortLabel: 'Device', Icon: Monitor },
] as const satisfies readonly { value: Theme; label: string; shortLabel: string; Icon: unknown }[];

interface ThemeToggleProps {
  current: Theme;
  /** Unique per placement: the sidebar and the drawer are both in the page. */
  id: string;
  /** The drawer shows text beside each icon; the sidebar shows icons with tooltips. */
  withLabels?: boolean;
  className?: string;
}

/**
 * Light / dark / match-my-device (TASK-034). A plain form posting to a Server Action, so it adds
 * no script of its own beyond ThemeOption's busy state, and works before the page has hydrated.
 */
export function ThemeToggle({ current, id, withLabels = false, className }: ThemeToggleProps) {
  const labelId = `${id}-label`;
  return (
    <form
      action={setTheme}
      className={cn(
        'flex gap-2',
        withLabels ? 'flex-col' : 'items-center justify-between',
        className,
      )}
    >
      <p id={labelId} className="text-xs font-semibold tracking-wide text-fg-muted uppercase">
        Theme
      </p>
      <div role="group" aria-labelledby={labelId} className="flex gap-1">
        {OPTIONS.map(({ value, label, shortLabel, Icon }) => (
          <ThemeOption
            key={value}
            value={value}
            label={label}
            shortLabel={withLabels ? shortLabel : undefined}
            icon={<Icon aria-hidden />}
            pressed={current === value}
          />
        ))}
      </div>
    </form>
  );
}
