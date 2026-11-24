import { ChevronDown } from 'lucide-react';
import { type ComponentProps } from 'react';
import { cn } from '@/lib/utils/cn';

/**
 * Native form controls. Base font is 16px so iOS Safari never zooms on focus (US-06).
 * Error state is driven by `aria-invalid` — pass it via FormField's control props.
 */
const controlBase =
  'w-full rounded-md border border-border-strong bg-surface text-base text-fg shadow-xs transition-colors placeholder:text-fg-muted hover:border-fg-muted focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring disabled:cursor-not-allowed disabled:bg-surface-muted disabled:text-fg-muted aria-invalid:border-rejected aria-invalid:focus-visible:outline-rejected';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input className={cn(controlBase, 'h-11 px-3', className)} {...props} />;
}

export function DateField({ className, ...props }: Omit<ComponentProps<'input'>, 'type'>) {
  return (
    <input
      type="date"
      className={cn(controlBase, 'h-11 min-w-0 appearance-none px-3', className)}
      {...props}
    />
  );
}

export function Textarea({ className, rows = 4, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      rows={rows}
      className={cn(controlBase, 'min-h-24 px-3 py-2.5', className)}
      {...props}
    />
  );
}

export function Select({ className, children, ...props }: ComponentProps<'select'>) {
  return (
    <div className="relative">
      <select className={cn(controlBase, 'h-11 appearance-none pr-10 pl-3', className)} {...props}>
        {children}
      </select>
      <ChevronDown
        aria-hidden
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-fg-muted"
      />
    </div>
  );
}
