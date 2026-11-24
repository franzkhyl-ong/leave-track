// @vitest-environment node
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError } from '@/lib/api/errors';
import { withErrorHandling } from '@/lib/api/handler';
import { fail, ok } from '@/lib/api/response';

const req = () => new NextRequest('http://localhost:3000/api/test');
const ctx = { params: Promise.resolve({}) };

describe('API envelope', () => {
  it('wraps success payloads', async () => {
    const response = ok({ id: 1 });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: { id: 1 } });
  });

  it('maps error codes to HTTP status', async () => {
    const response = fail('FORBIDDEN', 'Not your direct report');
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      success: false,
      error: { code: 'FORBIDDEN', message: 'Not your direct report' },
    });
  });
});

describe('withErrorHandling', () => {
  it('turns AppError into its error response', async () => {
    const handler = withErrorHandling(async () => {
      throw new AppError('NOT_FOUND', 'Request not found');
    });
    const response = await handler(req(), ctx);
    expect(response.status).toBe(404);
    expect((await response.json()).error).toEqual({
      code: 'NOT_FOUND',
      message: 'Request not found',
    });
  });

  it('turns ZodError into VALIDATION_ERROR', async () => {
    const handler = withErrorHandling(async () => {
      z.object({ start: z.string() }).parse({});
      return ok(null);
    });
    const response = await handler(req(), ctx);
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('VALIDATION_ERROR');
  });

  it('hides unexpected errors behind INTERNAL', async () => {
    const handler = withErrorHandling(async () => {
      throw new Error('connection string postgres://secret@host leaked');
    });
    const response = await handler(req(), ctx);
    const body = await response.json();
    expect(response.status).toBe(500);
    expect(body.error.code).toBe('INTERNAL');
    expect(JSON.stringify(body)).not.toContain('secret');
  });
});
