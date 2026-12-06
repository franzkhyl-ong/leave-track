// @vitest-environment node
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/client-errors/route';
import type * as Sentry from '@/lib/monitoring/sentry';
import { browserFamily } from '@/lib/monitoring/user-agent';

/**
 * POST /api/client-errors (TASK-032) at the HTTP boundary: anyone may report, but only the fields
 * the browser reporter sends, each with a maximum, as JSON of at most 16 KB. The reporter is a
 * spy here; what it sends to Sentry is tests/monitoring.test.ts.
 */

const captureBrowserError = vi.hoisted(() => vi.fn());
vi.mock('@/lib/monitoring/sentry', async (importOriginal) => ({
  ...(await importOriginal<typeof Sentry>()),
  captureBrowserError,
  captureError: vi.fn(),
}));

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

const REPORT = {
  kind: 'uncaught',
  type: 'TypeError',
  message: 'undefined is not an object',
  stack: 'render@https://leave-track.example/_next/static/chunks/app.js:1:2345',
  path: '/requests/new',
};

function call(body: unknown, headers: Record<string, string> = {}) {
  const request = new NextRequest('http://localhost:3000/api/client-errors', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': IPHONE, ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return POST(request, { params: Promise.resolve({}) });
}

beforeEach(() => {
  captureBrowserError.mockReset().mockResolvedValue(undefined);
});

describe('POST /api/client-errors', () => {
  it('takes a report from anyone — no session — and passes it on with a coarse browser family', async () => {
    const response = await call(REPORT);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ success: true, data: {} });
    expect(captureBrowserError).toHaveBeenCalledOnce();
    expect(captureBrowserError).toHaveBeenCalledWith({ ...REPORT, browser: 'Safari mobile' });
    // Never the User-Agent string itself.
    expect(JSON.stringify(captureBrowserError.mock.calls)).not.toContain('iPhone OS');
  });

  it('cuts a query string or fragment off the path, whatever the caller sent (AC3)', async () => {
    await call({ ...REPORT, path: '/requests?email=maya.santos%40example.com#x' });
    expect(captureBrowserError.mock.calls[0]![0].path).toBe('/requests');
  });

  it.each([
    ['an unknown field', { ...REPORT, cookie: 'lt_session=abc' }, /Unknown field: cookie/],
    ['an unknown kind', { ...REPORT, kind: 'console' }, null],
    ['a missing type', { ...REPORT, type: '' }, null],
    ['a message over 1000 characters', { ...REPORT, message: 'x'.repeat(1001) }, null],
    ['a stack over 8000 characters', { ...REPORT, stack: 'x'.repeat(8001) }, null],
    ['a full URL as the path', { ...REPORT, path: 'https://evil.example/' }, null],
    ['a control character', { ...REPORT, message: 'bad\u0000byte' }, /special characters/],
  ])('refuses %s with 400 and reports nothing', async (_, body, message) => {
    const response = await call(body);
    expect(response.status).toBe(400);
    const { error } = await response.json();
    expect(error.code).toBe('VALIDATION_ERROR');
    if (message) expect(error.message).toMatch(message);
    expect(captureBrowserError).not.toHaveBeenCalled();
  });

  it('refuses a body that isn’t JSON (400) or is over 16 KB (413)', async () => {
    expect((await call(REPORT, { 'content-type': 'text/plain' })).status).toBe(400);
    expect((await call('{not json')).status).toBe(400);
    expect((await call({ ...REPORT, message: 'x'.repeat(17 * 1024) })).status).toBe(413);
    expect(captureBrowserError).not.toHaveBeenCalled();
  });
});

describe('browserFamily', () => {
  it.each([
    [IPHONE, 'Safari mobile'],
    [
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      'Chrome mobile',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1',
      'Chrome mobile',
    ],
    [
      'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',
      'Samsung mobile',
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      'Edge desktop',
    ],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.7; rv:133.0) Gecko/20100101 Firefox/133.0',
      'Firefox desktop',
    ],
    ['curl/8.7.1', 'other desktop'],
    [null, 'other desktop'],
  ])('%s → %s', (userAgent, family) => {
    expect(browserFamily(userAgent)).toBe(family);
  });
});
