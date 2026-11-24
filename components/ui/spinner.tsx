import { LoaderCircle } from 'lucide-react';
import { cn } from '@/lib/utils/cn';

interface SpinnerProps {
  className?: string;
  /** Announced to screen readers. Omit when the parent already conveys busy state (e.g. aria-busy). */
  label?: string;
}

export function Spinner({ className, label }: SpinnerProps) {
  return (
    <span className="inline-flex items-center" role={label ? 'status' : undefined}>
      <LoaderCircle aria-hidden className={cn('size-4 animate-spin', className)} />
      {label ? <span className="sr-only">{label}</span> : null}
    </span>
  );
}
