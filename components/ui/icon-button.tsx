import { cva, type VariantProps } from 'class-variance-authority';
import { type ComponentProps, type ReactNode } from 'react';
import { cn } from '@/lib/utils/cn';

const iconButtonVariants = cva(
  'inline-flex shrink-0 items-center justify-center rounded-md transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-5',
  {
    variants: {
      variant: {
        ghost: 'text-fg hover:bg-surface-muted',
        secondary: 'border border-border-strong bg-surface text-fg hover:bg-surface-muted',
      },
      size: {
        md: 'size-10',
        lg: 'size-11',
      },
    },
    defaultVariants: { variant: 'ghost', size: 'md' },
  },
);

export interface IconButtonProps
  extends
    Omit<ComponentProps<'button'>, 'children' | 'aria-label'>,
    VariantProps<typeof iconButtonVariants> {
  /** Required — icon-only buttons have no visible text. */
  label: string;
  icon: ReactNode;
}

export function IconButton({
  label,
  icon,
  variant,
  size,
  className,
  type = 'button',
  ...props
}: IconButtonProps) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cn(iconButtonVariants({ variant, size }), className)}
      {...props}
    >
      {icon}
    </button>
  );
}
