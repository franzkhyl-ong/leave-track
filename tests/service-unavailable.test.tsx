import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ServiceUnavailable } from '@/components/status/service-unavailable';
import type * as SessionModule from '@/lib/auth/session';
import { DatabaseUnavailableError, resetDatabaseAvailability } from '@/lib/db/availability';

/**
 * What a person sees while the database can't be reached (TASK-030, #30): the page itself, the
 * layout's fallback when the database drops after the proxy, and the session lookup that feeds it.
 */

const requireSession = vi.hoisted(() => vi.fn());
const findSession = vi.hoisted(() => vi.fn());
const captureError = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/session', async (original) => ({
  ...(await original<typeof SessionModule>()),
  requireSession,
}));
vi.mock('@/lib/data/sessions', () => ({ findSession }));
vi.mock('@/lib/monitoring/sentry', () => ({ captureError }));
// The layout's imports reach server-only modules; this test renders it in jsdom.
vi.mock('server-only', () => ({}));
vi.mock('@/lib/data/team', () => ({ countPendingApprovals: vi.fn() }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => ({ name: 'lt_session', value: 'x'.repeat(43) }) }),
}));

beforeEach(() => {
  resetDatabaseAvailability();
  requireSession.mockReset();
  findSession.mockReset();
  captureError.mockReset().mockResolvedValue(undefined);
});

describe('ServiceUnavailable', () => {
  it('says what is wrong in a heading, reassures, and offers a 40px Try again', () => {
    render(<ServiceUnavailable />);
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'LeaveTrack is temporarily unavailable' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/requests and balances are safe/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });
});

describe('the app layout during an outage', () => {
  const layout = async () =>
    (await import('@/app/(app)/layout')).default({ children: <p>the page</p> });

  it('shows the outage page instead of the shell, and reports it', async () => {
    requireSession.mockRejectedValue(new DatabaseUnavailableError());
    render(await layout());
    expect(
      screen.getByRole('heading', { name: 'LeaveTrack is temporarily unavailable' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('the page')).not.toBeInTheDocument();
    expect(captureError).toHaveBeenCalledWith(expect.any(DatabaseUnavailableError), {
      source: 'render',
      tags: { what: 'session' },
    });
  });

  it('leaves any other failure (and a redirect) to Next', async () => {
    const bug = new Error('relation "sessions" does not exist');
    requireSession.mockRejectedValue(bug);
    await expect(layout()).rejects.toBe(bug);
    expect(captureError).not.toHaveBeenCalled();
  });
});

describe('getSession during an outage', () => {
  it('turns the driver’s error into DatabaseUnavailableError', async () => {
    const pooler = Object.assign(new Error('(ENOTFOUND) tenant/user x.y not found'), {
      code: 'XX000',
    });
    findSession.mockRejectedValue(pooler);
    const { getSession } = await import('@/lib/auth/session');
    await expect(getSession()).rejects.toBeInstanceOf(DatabaseUnavailableError);
  });

  it('passes any other error through untouched', async () => {
    const bug = new Error('boom');
    findSession.mockRejectedValue(bug);
    const { getSession } = await import('@/lib/auth/session');
    await expect(getSession()).rejects.toBe(bug);
  });
});
