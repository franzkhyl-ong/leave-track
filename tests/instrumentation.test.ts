// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestError } from '@/instrumentation';

/** Next's onRequestError hook (TASK-023): reports real failures, skips control flow. */

const captureError = vi.hoisted(() => vi.fn());
vi.mock('@/lib/monitoring/sentry', () => ({ captureError }));

const request = { path: '/dashboard?tab=1', method: 'GET', headers: { cookie: 'lt_session=x' } };
const context = {
  routerKind: 'App Router',
  routePath: '/(app)/dashboard',
  routeType: 'render',
  renderSource: 'react-server-components',
  revalidateReason: undefined,
  renderType: 'dynamic',
} as const;

beforeEach(() => {
  captureError.mockReset().mockResolvedValue(undefined);
  vi.stubEnv('NEXT_RUNTIME', 'nodejs');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('onRequestError', () => {
  it('reports a render error with its route — and never the request headers', async () => {
    const error = Object.assign(new Error('boom'), { digest: '4012345' });
    await onRequestError(error, request, context);
    expect(captureError).toHaveBeenCalledWith(error, {
      source: 'render',
      path: '/dashboard?tab=1', // the reporter drops the query
      method: 'GET',
      tags: { routePath: '/(app)/dashboard', renderSource: 'react-server-components' },
    });
    expect(JSON.stringify(captureError.mock.calls)).not.toContain('lt_session');
  });

  it.each([
    'NEXT_REDIRECT;replace;/login;307;',
    'NEXT_NOT_FOUND',
    'NEXT_HTTP_ERROR_FALLBACK;404',
    'DYNAMIC_SERVER_USAGE',
    'BAILOUT_TO_CLIENT_SIDE_RENDERING',
  ])('skips Next control flow (%s)', async (digest) => {
    await onRequestError(Object.assign(new Error(digest), { digest }), request, context);
    expect(captureError).not.toHaveBeenCalled();
  });

  it('reports one failure once, though Next calls it twice with the same digest', async () => {
    const error = Object.assign(new Error('permission denied for table sessions'), {
      digest: '221226005',
    });
    await onRequestError(error, request, context);
    await onRequestError(error, request, context);
    await onRequestError(Object.assign(new Error('other'), { digest: '99' }), request, context);
    expect(captureError).toHaveBeenCalledTimes(2);
  });

  it('does nothing outside the Node runtime', async () => {
    vi.stubEnv('NEXT_RUNTIME', 'edge');
    await onRequestError(new Error('boom'), request, context);
    expect(captureError).not.toHaveBeenCalled();
  });
});
