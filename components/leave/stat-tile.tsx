import { ArrowRight, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils/cn';

interface StatTileProps {
  label: string;
  value: string | number;
  hint?: string;
  icon: LucideIcon;
  href?: string;
  /** Extra lines under the hint, e.g. what needs attention (TASK-043). */
  details?: ReactNode;
  className?: string;
}

export function StatTile({
  label,
  value,
  hint,
  icon: Icon,
  href,
  details,
  className,
}: StatTileProps) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-fg-muted">{label}</p>
        <span className="flex size-8 items-center justify-center rounded-md bg-primary-subtle text-primary">
          <Icon aria-hidden className="size-4" />
        </span>
      </div>
      <p className="mt-2 text-3xl font-semibold tracking-tight text-fg tabular-nums">{value}</p>
      {hint ? (
        <p className="mt-1 flex items-center gap-1 text-sm text-fg-muted">
          {hint}
          {href ? <ArrowRight aria-hidden className="size-3.5" /> : null}
        </p>
      ) : null}
      {details}
    </>
  );

  return (
    <Card
      className={cn(
        'p-4 md:p-5',
        href && 'transition-colors hover:border-border-strong',
        className,
      )}
    >
      {href ? (
        <Link href={href} className="block rounded-md">
          {body}
        </Link>
      ) : (
        body
      )}
    </Card>
  );
}
