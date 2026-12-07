'use client';

import { type MouseEvent, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import { IconButton } from '@/components/ui/icon-button';
import { cn } from '@/lib/utils/cn';

interface ThemeOptionProps {
  value: string;
  /** The accessible name, e.g. "Match my device". */
  label: string;
  /** Shown beside the icon in the drawer; must be part of `label` (WCAG 2.5.3). */
  shortLabel?: string;
  icon: ReactNode;
  pressed: boolean;
}

const PRESSED = 'aria-pressed:bg-primary-subtle aria-pressed:text-primary';

/**
 * One choice in the theme toggle (TASK-034). The only client part: while the Server Action runs,
 * the other choices are disabled and the one being saved is busy. That one stays enabled (only
 * aria-disabled, its clicks ignored) — disabling the focused button would drop keyboard focus to
 * the page. Icons arrive rendered from the server.
 */
export function ThemeOption({ value, label, shortLabel, icon, pressed }: ThemeOptionProps) {
  const { pending, data } = useFormStatus();
  const saving = pending && data?.get('theme') === value;
  const common = {
    type: 'submit' as const,
    name: 'theme',
    value,
    'aria-pressed': pressed,
    'aria-busy': saving || undefined,
    'aria-disabled': saving || undefined,
    disabled: pending && !saving,
    onClick: (event: MouseEvent<HTMLButtonElement>) => {
      if (pending) event.preventDefault();
    },
  };

  if (!shortLabel) {
    return (
      <IconButton
        {...common}
        label={label}
        icon={icon}
        className={cn(PRESSED, 'aria-disabled:opacity-50')}
      />
    );
  }
  return (
    <button
      {...common}
      aria-label={label}
      className={cn(
        'inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-md px-2 text-sm font-medium text-fg-muted transition-colors hover:bg-surface-muted hover:text-fg disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
        PRESSED,
      )}
    >
      {icon}
      {shortLabel}
    </button>
  );
}
