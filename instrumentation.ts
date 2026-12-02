import { type Instrumentation } from 'next';

/**
 * Next.js reports errors nothing else caught — Server Component renders, server actions, the
 * proxy — here (TASK-023). Route handlers (`withErrorHandling`) and page reads (`loadOrError`)
 * report their own and don't rethrow, so nothing is reported twice. Next's control-flow
 * "errors" (redirect, notFound, dynamic bail-outs) aren't failures and are skipped.
 */

const CONTROL_FLOW =
  /^(NEXT_REDIRECT|NEXT_NOT_FOUND|NEXT_HTTP_ERROR_FALLBACK|DYNAMIC_SERVER_USAGE|BAILOUT_TO_CLIENT_SIDE_RENDERING)/;

/** Next can call this more than once for one failure (same digest); report it once. */
const DUPLICATE_WINDOW_MS = 30_000;
const recent = new Map<string, number>();

function seenRecently(digest: string, now = Date.now()): boolean {
  for (const [key, at] of recent) if (now - at > DUPLICATE_WINDOW_MS) recent.delete(key);
  if (recent.has(digest)) return true;
  if (recent.size < 500) recent.set(digest, now);
  return false;
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const digest =
    typeof error === 'object' && error !== null && 'digest' in error
      ? String((error as { digest: unknown }).digest)
      : undefined;
  if (digest && CONTROL_FLOW.test(digest)) return;
  if (digest && seenRecently(digest)) return;

  const { captureError } = await import('@/lib/monitoring/sentry');
  await captureError(error, {
    source: context.routeType,
    path: request.path,
    method: request.method,
    tags: { routePath: context.routePath, renderSource: context.renderSource },
  });
};
