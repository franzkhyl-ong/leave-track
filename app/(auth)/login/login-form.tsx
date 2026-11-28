'use client';

import { useActionState } from 'react';
import { signIn, type SignInState } from '@/app/(auth)/login/actions';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form-controls';
import { FormField } from '@/components/ui/form-field';

interface LoginFormProps {
  next?: string;
  disabled?: boolean;
}

/**
 * Two steps (ADR-LeaveTrack-E003): email → 6-digit code. One server action; the button pressed
 * sends its `intent`. In the code step the first button is "Sign in", so Enter verifies.
 */
export function LoginForm({ next, disabled = false }: LoginFormProps) {
  const [state, formAction, isPending] = useActionState<SignInState, FormData>(signIn, {
    step: 'email',
  });

  if (state.step === 'code' && state.email) {
    return (
      <form action={formAction} className="flex flex-col gap-5">
        {next ? <input type="hidden" name="next" value={next} /> : null}
        <input type="hidden" name="email" value={state.email} />
        {state.notice ? <Alert variant="info">{state.notice}</Alert> : null}

        <FormField
          id="code"
          label="6-digit code"
          hint={`Sent to ${state.email}`}
          error={state.error}
        >
          {(control) => (
            <Input
              {...control}
              name="code"
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern="[0-9 ]*"
              maxLength={7}
              placeholder="123456"
              required
              disabled={disabled}
            />
          )}
        </FormField>

        <Button
          type="submit"
          name="intent"
          value="verify"
          size="lg"
          fullWidth
          isLoading={isPending}
          disabled={disabled}
        >
          {isPending ? 'Signing in…' : 'Sign in'}
        </Button>
        <div className="flex flex-wrap justify-between gap-2">
          <Button type="submit" name="intent" value="send" variant="ghost" formNoValidate>
            Send a new code
          </Button>
          <Button type="submit" name="intent" value="restart" variant="ghost" formNoValidate>
            Use a different email
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-5">
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <FormField
        id="email"
        label="Work email"
        hint="We’ll email you a 6-digit code. No password needed."
        error={state.error}
      >
        {(control) => (
          <Input
            {...control}
            name="email"
            type="email"
            autoComplete="email"
            inputMode="email"
            placeholder="you@company.com"
            defaultValue={state.email}
            required
            disabled={disabled}
          />
        )}
      </FormField>

      <Button
        type="submit"
        name="intent"
        value="send"
        size="lg"
        fullWidth
        isLoading={isPending}
        disabled={disabled}
      >
        {isPending ? 'Sending…' : 'Email me a code'}
      </Button>
    </form>
  );
}
