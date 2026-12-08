import { LogOut } from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { ROLE_LABELS, type Role } from '@/lib/types/domain';
import { cn } from '@/lib/utils/cn';

interface UserMenuProps {
  name: string;
  email: string;
  role: Role;
  className?: string;
}

export function UserMenu({ name, email, role, className }: UserMenuProps) {
  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <div className="flex items-center gap-3">
        <Avatar name={name} />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-fg">{name}</p>
          <p className="truncate text-xs text-fg-muted">{email}</p>
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <Badge variant="primary">{ROLE_LABELS[role]}</Badge>
        {/* A plain form post, not a server action: it works even once the session has ended. */}
        <form method="post" action="/api/auth/sign-out">
          <button
            type="submit"
            className="inline-flex h-10 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-fg-muted transition-colors hover:bg-surface-muted hover:text-fg"
          >
            <LogOut aria-hidden className="size-4" />
            Sign out
          </button>
        </form>
      </div>
    </div>
  );
}
