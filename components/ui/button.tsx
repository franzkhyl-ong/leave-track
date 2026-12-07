import { cva, type VariantProps } from 'class-variance-authority';
import Link from 'next/link';
import { type ComponentProps, type ReactNode } from 'react';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils/cn';

export const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-md font-medium whitespace-nowrap transition-colors select-none disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        // The logo blue with midnight text (TASK-034); the variant keeps its name for callers.
        primary: 'bg-action text-action-fg shadow-xs hover:bg-action-hover',
        secondary:
          'border border-border-strong bg-surface text-fg shadow-xs hover:bg-surface-muted',
        ghost: 'text-fg hover:bg-surface-muted',
        danger: 'bg-danger text-danger-fg shadow-xs hover:bg-danger-hover',
      },
      size: {
        sm: 'h-8 px-3 text-sm',
        md: 'h-10 px-4 text-sm',
        lg: 'h-12 px-5 text-base',
      },
      fullWidth: {
        true: 'w-full',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

type ButtonVariantProps = VariantProps<typeof buttonVariants>;

export interface ButtonProps extends ComponentProps<'button'>, ButtonVariantProps {
  isLoading?: boolean;
  leftIcon?: ReactNode;
}

export function Button({
  className,
  variant,
  size,
  fullWidth,
  isLoading = false,
  leftIcon,
  disabled,
  children,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(buttonVariants({ variant, size, fullWidth }), className)}
      disabled={disabled || isLoading}
      aria-busy={isLoading || undefined}
      {...props}
    >
      {isLoading ? <Spinner /> : leftIcon}
      {children}
    </button>
  );
}

export interface ButtonLinkProps extends ComponentProps<typeof Link>, ButtonVariantProps {
  leftIcon?: ReactNode;
}

export function ButtonLink({
  className,
  variant,
  size,
  fullWidth,
  leftIcon,
  children,
  ...props
}: ButtonLinkProps) {
  return (
    <Link className={cn(buttonVariants({ variant, size, fullWidth }), className)} {...props}>
      {leftIcon}
      {children}
    </Link>
  );
}
