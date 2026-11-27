import Link from 'next/link';
import { cn } from '@/lib/utils/cn';

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" aria-hidden className={cn('size-8 shrink-0', className)}>
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <path
        d="M7 19c2.2 0 2.2-2 4.5-2s2.3 2 4.5 2 2.3-2 4.5-2 2.3 2 4.5 2"
        className="stroke-primary-fg"
        strokeWidth="2.2"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d="M10 12.5h12"
        className="stroke-primary-fg"
        strokeWidth="2.2"
        strokeLinecap="round"
        opacity=".7"
      />
    </svg>
  );
}

export function Logo({ href = '/dashboard', className }: { href?: string; className?: string }) {
  return (
    <Link
      href={href}
      className={cn('inline-flex min-h-10 items-center gap-2.5 rounded-md text-fg', className)}
      aria-label="LeaveTrack home"
    >
      <LogoMark />
      <span className="text-lg font-semibold tracking-tight">LeaveTrack</span>
    </Link>
  );
}
