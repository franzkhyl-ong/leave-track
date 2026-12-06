/**
 * Content-Security-Policy (TASK-029, backlog #2). Built per request in `proxy.ts`:
 *
 * - **Pages** get a fresh random nonce. Next.js reads it from the request's CSP header and stamps
 *   it on every script it renders, so `script-src` needs no `'unsafe-inline'`: a script someone
 *   manages to inject can't know the nonce, and doesn't run. `'strict-dynamic'` lets those
 *   trusted scripts load Next's later chunks; `'self'` is only a fallback for old browsers.
 * - **Styles** keep `'unsafe-inline'` (backlog #58): a nonce can't cover `style=""` attributes,
 *   and an injected style can't run code.
 * - **API responses** are JSON, which never needs anything: `default-src 'none'`.
 *
 * Files outside the proxy's matcher (`_next/static`, `icon.svg`, images and fonts) get **no**
 * CSP — they are the app's own build output. Never serve a user-supplied file (an SVG can carry
 * script) from a path the matcher skips.
 *
 * `'unsafe-eval'` and `ws:` are for the dev server only (React Refresh, hot reload). No
 * `upgrade-insecure-requests`: every resource is same-origin, HSTS covers production, and it
 * would break http://localhost.
 */

/** 128 random bits, base64 — fresh for every request. */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

export function pageCsp(nonce: string, { dev = process.env.NODE_ENV !== 'production' } = {}) {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${dev ? ' ws:' : ''}`,
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
  ].join('; ');
}

export const API_CSP = "default-src 'none'; frame-ancestors 'none'";
