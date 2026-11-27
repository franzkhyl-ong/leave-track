import { cva, type VariantProps } from 'class-variance-authority';
import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from 'lucide-react';
import { type ReactNode } from 'react';
import { cn } from '@/lib/utils/cn';

const alertVariants = cva('flex gap-3 rounded-md border px-4 py-3 text-sm', {
  variants: {
    variant: {
      info: 'border-info/25 bg-info-subtle text-info',
      success: 'border-approved/25 bg-approved-subtle text-approved',
      warning: 'border-pending/25 bg-pending-subtle text-pending',
      error: 'border-rejected/25 bg-rejected-subtle text-rejected',
    },
  },
  defaultVariants: { variant: 'info' },
});

const ICONS: Record<NonNullable<VariantProps<typeof alertVariants>['variant']>, LucideIcon> = {
  info: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  error: CircleAlert,
};

interface AlertProps extends VariantProps<typeof alertVariants> {
  title?: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  /**
   * `false` drops the alert/status role — for an Alert placed inside a live region that already
   * announces it (one announcement, not two).
   */
  live?: boolean;
}

export function Alert({
  variant = 'info',
  title,
  children,
  action,
  className,
  live = true,
}: AlertProps) {
  const Icon = ICONS[variant ?? 'info'];
  return (
    <div
      role={live ? (variant === 'error' ? 'alert' : 'status') : undefined}
      className={cn(alertVariants({ variant }), className)}
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={cn(title && 'mt-0.5', 'text-fg')}>{children}</div> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
