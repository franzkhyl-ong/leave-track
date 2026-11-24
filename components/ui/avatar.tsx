import { cva, type VariantProps } from 'class-variance-authority';
import { initials } from '@/lib/utils/format';
import { cn } from '@/lib/utils/cn';

const avatarVariants = cva(
  'inline-flex shrink-0 items-center justify-center rounded-full bg-primary-subtle font-semibold text-primary',
  {
    variants: {
      size: {
        sm: 'size-8 text-xs',
        md: 'size-10 text-sm',
      },
    },
    defaultVariants: { size: 'md' },
  },
);

interface AvatarProps extends VariantProps<typeof avatarVariants> {
  name: string;
  className?: string;
}

/** Decorative — always render the person's name as visible text alongside. */
export function Avatar({ name, size, className }: AvatarProps) {
  return (
    <span aria-hidden className={cn(avatarVariants({ size }), className)}>
      {initials(name)}
    </span>
  );
}
