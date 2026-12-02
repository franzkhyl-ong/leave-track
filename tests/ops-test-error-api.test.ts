// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '@/lib/logger';
import type * as Monitoring from '@/lib/monitoring/sentry';

/**
 * POST /api/ops/test-error (TASK-023): HR only; it fails on purpose through the real
 * unexpected-error path, so the error tracker receives it (with its email and token scrubbed —
 * the reporter itself is tests/monitoring.test.ts).
 */

const cookieJar = vi.hoisted(() => ({ role: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'lt_session' && cookieJar.role ? { name, value: cookieJar.role } : undefined,
  }),
}));
vi.mock('@/lib/data/sessions', async () => ({
  findSession: (await import('./support/fake-sessions')).findSessionByRole,
}));
const captureError = vi.hoisted(() => vi.fn());
vi.mock('@/lib/monitoring/sentry', () => ({ captureError }));

const { POST } = await import('@/app/api/ops/test-error/route');

function post(contentType = 'application/json') {
  const request = new NextRequest('http://localhost:3000/api/ops/test-error', {
    method: 'POST',
    headers: { 'content-type': contentType },
    body: '{}',
  });
  return POST(request, { params: Promise.resolve({}) });
}

beforeEach(() => {
  cookieJar.role = 'hr_admin';
  captureError.mockReset().mockResolvedValue(undefined);
  vi.spyOn(logger, 'error').mockImplementation(() => undefined);
});

describe('POST /api/ops/test-error', () => {
  it('returns 401 without a session and reports nothing', async () => {
    cookieJar.role = undefined;
    expect((await post()).status).toBe(401);
    expect(captureError).not.toHaveBeenCalled();
  });

  it.each(['employee', 'manager'])('returns 403 for a %s and reports nothing', async (role) => {
    cookieJar.role = role;
    const response = await post();
    expect(response.status).toBe(403);
    expect((await response.json()).error).toEqual({
      code: 'FORBIDDEN',
      message: 'Only HR can send a test error',
    });
    expect(captureError).not.toHaveBeenCalled();
  });

  it('refuses a cross-site form post (not JSON)', async () => {
    expect((await post('application/x-www-form-urlencoded')).status).toBe(400);
    expect(captureError).not.toHaveBeenCalled();
  });

  it('for HR: fails on purpose with the standard 500, and the error goes to the tracker', async () => {
    const response = await post();
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      success: false,
      error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' },
    });
    expect(captureError).toHaveBeenCalledOnce();
    const [error, context] = captureError.mock.calls[0]!;
    expect(error).toMatchObject({ name: 'MonitoringTestError' });
    expect(context).toEqual({ source: 'route', path: '/api/ops/test-error', method: 'POST' });

    // What Sentry would receive: the made-up email and token arrive scrubbed (AC1, the demo).
    expect((error as Error).message).toMatch(/maya\.santos@example\.com.*Bearer eyJ/);
    const { errorEvent } = await vi.importActual<typeof Monitoring>('@/lib/monitoring/sentry');
    const event = JSON.stringify(errorEvent(error, context));
    expect(event).toContain('[email]');
    expect(event).toContain('Bearer [token]');
    expect(event).not.toMatch(/maya|eyJ/);
  });
});
