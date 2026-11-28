import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The two-step sign-in form (TASK-019). The server action is a spy; it's tested in sign-in.test.ts. */

const signIn = vi.hoisted(() => vi.fn());
vi.mock('@/app/(auth)/login/actions', () => ({ signIn }));

const { LoginForm } = await import('@/app/(auth)/login/login-form');

beforeEach(() => {
  signIn.mockReset().mockImplementation(async (_previous: unknown, formData: FormData) => ({
    step: 'code',
    email: String(formData.get('email')).toLowerCase(),
    notice: 'If that email is registered, we’ve sent a 6-digit code to it.',
  }));
});

describe('LoginForm', () => {
  it('asks for an email only — no role picker (TASK-019 AC3)', () => {
    render(<LoginForm />);
    expect(screen.getByLabelText('Work email')).toHaveAttribute('autocomplete', 'email');
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByText(/sign in as/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Email me a code' })).toBeEnabled();
  });

  it('moves to the code step, set up for one-time codes on a phone', async () => {
    const user = userEvent.setup();
    render(<LoginForm next="/balance" />);
    await user.type(screen.getByLabelText('Work email'), 'Maya.Santos@example.com');
    await user.click(screen.getByRole('button', { name: 'Email me a code' }));

    const code = await screen.findByLabelText('6-digit code');
    expect(code).toHaveAttribute('autocomplete', 'one-time-code');
    expect(code).toHaveAttribute('inputmode', 'numeric');
    expect(screen.getByText(/If that email is registered/)).toBeInTheDocument();
    expect(screen.getByText('Sent to maya.santos@example.com')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send a new code' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use a different email' })).toBeInTheDocument();

    const sent = signIn.mock.calls[0]![1] as FormData;
    expect(sent.get('intent')).toBe('send');
    expect(sent.get('next')).toBe('/balance');
  });

  it('verifies with Enter: "Sign in" is the code step’s first button', async () => {
    const user = userEvent.setup();
    render(<LoginForm />);
    await user.type(screen.getByLabelText('Work email'), 'maya.santos@example.com{Enter}');
    await user.type(await screen.findByLabelText('6-digit code'), '123456{Enter}');
    await waitFor(() => expect(signIn).toHaveBeenCalledTimes(2));
    const sent = signIn.mock.calls[1]![1] as FormData;
    expect(sent.get('intent')).toBe('verify');
    expect(sent.get('code')).toBe('123456');
    expect(sent.get('email')).toBe('maya.santos@example.com');
  });

  it('shows the error on the field it belongs to', async () => {
    signIn.mockResolvedValueOnce({
      step: 'email',
      email: 'x@y.z',
      error: 'Enter a valid email address',
    });
    const user = userEvent.setup();
    render(<LoginForm />);
    await user.type(screen.getByLabelText('Work email'), 'x@y.z{Enter}');
    const email = await screen.findByLabelText('Work email');
    await waitFor(() => expect(email).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getByText('Enter a valid email address')).toBeInTheDocument();
    expect(email).toHaveValue('x@y.z'); // kept, not wiped
  });

  it('is disabled when sign-in isn’t configured', () => {
    render(<LoginForm disabled />);
    expect(screen.getByLabelText('Work email')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Email me a code' })).toBeDisabled();
  });
});
