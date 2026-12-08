// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canAccess, isPublicPath } from '@/lib/auth/access';

/**
 * POST /api/auth/sign-out (TASK-019 AC4; Sentry: "An unexpected response was received from the
 * server" on Sign out). Ends the session in the database, clears the cookie, and always lands on
 * /login — with no session too, which is what the server action got wrong.
 */

const revokeSession = vi.hoisted(() => vi.fn());
vi.mock('@/lib/data/sessions', () => ({ revokeSession }));
const captureError = vi.hoisted(() => vi.fn());
vi.mock('@/lib/monitoring/sentry', () => ({ captureError }));
const { POST } = await import('@/app/api/auth/sign-out/route');

const TOKEN = 'a'.repeat(43);
const signOut = (cookie?: string) =>
  POST(
    new NextRequest('http://localhost:3000/api/auth/sign-out', {
      method: 'POST',
      headers: cookie ? { cookie: `lt_session=${cookie}` } : {},
    }),
  );

function expectSignedOut(response: Response) {
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe('http://localhost:3000/login');
  // The cookie is cleared: set empty and already expired.
  expect(response.headers.get('set-cookie')).toMatch(
    /^lt_session=;.*Path=\/;.*Expires=Thu, 01 Jan 1970/,
  );
}

beforeEach(() => {
  revokeSession.mockReset().mockResolvedValue(undefined);
  captureError.mockReset().mockResolvedValue(undefined);
});

describe('POST /api/auth/sign-out', () => {
  it('revokes the session in the database, clears the cookie and goes to /login', async () => {
    expectSignedOut(await signOut(TOKEN));
    expect(revokeSession).toHaveBeenCalledWith(TOKEN);
  });

  it('with no session (ended, or a second click) still goes to /login, touching nothing', async () => {
    expectSignedOut(await signOut());
    expect(revokeSession).not.toHaveBeenCalled();
  });

  it('still clears the cookie when the database can’t be reached', async () => {
    revokeSession.mockRejectedValue(new Error('connection refused'));
    expectSignedOut(await signOut(TOKEN));
    expect(captureError).toHaveBeenCalledOnce(); // reported, so repeated failures are seen
  });

  it('needs no session to reach, and is the only sign-out path', () => {
    expect(isPublicPath('/api/auth/sign-out')).toBe(true);
    expect(isPublicPath('/api/auth/sign-out-x')).toBe(false);
    expect(isPublicPath('/api/auth')).toBe(false);
    expect(canAccess('/api/auth/sign-out', 'employee')).toBe(true);
  });
});
