'use client';

import { Briefcase, ShieldCheck, UserRound, type LucideIcon } from 'lucide-react';
import { useActionState } from 'react';
import { signIn, type SignInState } from '@/app/(auth)/login/actions';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form-controls';
import { FormField } from '@/components/ui/form-field';
import { ROLE_LABELS, type Role } from '@/lib/types/domain';
import { cn } from '@/lib/utils/cn';

const ROLE_OPTIONS: { role: Role; icon: LucideIcon; description: string }[] = [
  { role: 'employee', icon: UserRound, description: 'Request leave and check your balance' },
  { role: 'manager', icon: Briefcase, description: 'Approve requests from your direct reports' },
  { role: 'hr_admin', icon: ShieldCheck, description: 'Run audit reports and manage policies' },
];

interface LoginFormProps {
  next?: string;
  disabled?: boolean;
}

export function LoginForm({ next, disabled = false }: LoginFormProps) {
  const [state, formAction, isPending] = useActionState<SignInState, FormData>(signIn, {});

  return (
    <form action={formAction} className="flex flex-col gap-5">
      {next ? <input type="hidden" name="next" value={next} /> : null}
      {state.error ? <Alert variant="error">{state.error}</Alert> : null}

      <FormField id="email" label="Work email" hint="Any value works in demo mode.">
        {(control) => (
          <Input
            {...control}
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            placeholder="you@company.com"
            disabled={disabled}
          />
        )}
      </FormField>

      <fieldset disabled={disabled} className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium text-fg">Sign in as</legend>
        {ROLE_OPTIONS.map(({ role, icon: Icon, description }, index) => (
          <label
            key={role}
            className={cn(
              'flex cursor-pointer items-center gap-3 rounded-md border border-border-strong bg-surface p-3 transition-colors',
              'hover:bg-surface-muted has-checked:border-primary has-checked:bg-primary-subtle',
              'has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring',
            )}
          >
            <input
              type="radio"
              name="role"
              value={role}
              defaultChecked={index === 0}
              className="peer sr-only"
            />
            <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-surface-muted text-fg-muted peer-checked:bg-primary peer-checked:text-primary-fg">
              <Icon aria-hidden className="size-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-fg">{ROLE_LABELS[role]}</span>
              <span className="block text-sm text-fg-muted">{description}</span>
            </span>
          </label>
        ))}
      </fieldset>

      <Button type="submit" size="lg" fullWidth isLoading={isPending} disabled={disabled}>
        {isPending ? 'Signing in…' : 'Continue'}
      </Button>
    </form>
  );
}
