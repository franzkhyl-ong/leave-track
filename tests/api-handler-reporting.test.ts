// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ZodError } from 'zod';
import { AppError, type ErrorCode } from '@/lib/api/errors';
import { withErrorHandling } from '@/lib/api/handler';
import {
  DatabaseUnavailableError,
  isDatabaseKnownDown,
  resetDatabaseAvailability,
} from '@/lib/db/availability';
import { logger } from '@/lib/logger';

/**
 * withErrorHandling reports unexpected errors and 5xx AppErrors to the error tracker (TASK-023)
 * — never expected 4xx — and the response stays exactly the same.
 */

const captureError = vi.hoisted(() => vi.fn());
vi.mock('@/lib/monitoring/sentry', () => ({ captureError }));

function run(thrown: unknown) {
  const handler = withErrorHandling(async () => {
    throw thrown;
  });
  const request = new NextRequest('http://localhost:3000/api/leave-requests?x=1', {
    method: 'POST',
  });
  return handler(request, { params: Promise.resolve({}) });
}

beforeEach(() => {
  resetDatabaseAvailability();
  captureError.mockReset().mockResolvedValue(undefined);
  vi.spyOn(logger, 'error').mockImplementation(() => undefined);
});

describe('withErrorHandling → error tracker', () => {
  it('reports an unexpected error once, with the route but not the query, and answers 500', async () => {
    const error = new Error('connection terminated');
    const response = await run(error);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      success: false,
      error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' },
    });
    expect(captureError).toHaveBeenCalledOnce();
    expect(captureError).toHaveBeenCalledWith(error, {
      source: 'route',
      path: '/api/leave-requests',
      method: 'POST',
    });
  });

  it.each<ErrorCode>(['INTERNAL', 'SERVICE_UNAVAILABLE'])('reports a %s AppError', async (code) => {
    const response = await run(new AppError(code, 'Accrual job is not configured'));
    expect(response.status).toBeGreaterThanOrEqual(500);
    expect(captureError).toHaveBeenCalledOnce();
  });

  it('answers RATE_LIMITED with 429 and Retry-After, and doesn’t report it as an error', async () => {
    const response = await run(
      new AppError('RATE_LIMITED', 'Slow down', { retryAfterSeconds: 12.2 }),
    );
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('13'); // whole seconds, rounded up
    expect(captureError).not.toHaveBeenCalled();
  });

  it.each<ErrorCode>([
    'VALIDATION_ERROR',
    'UNAUTHORIZED',
    'FORBIDDEN',
    'NOT_FOUND',
    'CONFLICT',
    'RATE_LIMITED',
  ])('never reports an expected %s', async (code) => {
    const response = await run(new AppError(code, 'expected'));
    expect(response.status).toBeLessThan(500);
    expect(captureError).not.toHaveBeenCalled();
  });

  it('answers a database outage with 503 and Retry-After, not 500 — and reports it (#18)', async () => {
    const pooler = Object.assign(
      new Error('(ENOTFOUND) tenant/user leavetrack_app.ref not found'),
      {
        code: 'XX000',
        severity_local: 'FATAL',
      },
    );
    const response = await run(pooler);
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('30');
    const body = await response.json();
    expect(body).toEqual({
      success: false,
      error: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'LeaveTrack is temporarily unavailable. Try again in a moment.',
      },
    });
    expect(JSON.stringify(body)).not.toMatch(/tenant|leavetrack_app/);
    expect(captureError).toHaveBeenCalledOnce();
    const [reported] = captureError.mock.calls[0]!;
    expect(reported).toBeInstanceOf(DatabaseUnavailableError);
    expect((reported as Error).cause).toBe(pooler);
    expect(isDatabaseKnownDown()).toBe(true);
  });

  it('keeps a real database bug a 500, and marks nothing down', async () => {
    const bug = Object.assign(new Error('could not read block 7'), { code: 'XX000' });
    expect((await run(bug)).status).toBe(500);
    expect(isDatabaseKnownDown()).toBe(false);
  });

  it('never reports a validation failure', async () => {
    expect((await run(new ZodError([]))).status).toBe(400);
    expect(captureError).not.toHaveBeenCalled();
  });
});
