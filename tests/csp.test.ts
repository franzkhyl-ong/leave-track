// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { API_CSP, createNonce, pageCsp } from '@/lib/security/csp';

/** TASK-029 — the Content-Security-Policy the proxy sends (backlog #2). */

function directives(csp: string) {
  return Object.fromEntries(
    csp.split('; ').map((part) => {
      const [name = '', ...values] = part.split(' ');
      return [name, values];
    }),
  );
}

describe('createNonce', () => {
  it('is 128 random bits in base64, new every time', () => {
    const nonces = new Set(Array.from({ length: 1000 }, createNonce));
    expect(nonces.size).toBe(1000);
    for (const nonce of nonces) {
      expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
      expect(Buffer.from(nonce, 'base64')).toHaveLength(16);
    }
  });
});

describe('pageCsp', () => {
  it('allows only scripts carrying the nonce — no inline scripts, no eval (AC1)', () => {
    const csp = directives(pageCsp('abc123', { dev: false }));
    expect(csp['script-src']).toEqual(["'self'", "'nonce-abc123'", "'strict-dynamic'"]);
    expect(csp['script-src']).not.toContain("'unsafe-inline'");
    expect(csp['script-src']).not.toContain("'unsafe-eval'");
  });

  it('keeps every other directive', () => {
    expect(directives(pageCsp('n', { dev: false }))).toEqual({
      'default-src': ["'self'"],
      'script-src': ["'self'", "'nonce-n'", "'strict-dynamic'"],
      'style-src': ["'self'", "'unsafe-inline'"], // backlog #58
      'img-src': ["'self'", 'data:', 'blob:'],
      'font-src': ["'self'"],
      'connect-src': ["'self'"], // browser errors go to our own endpoint, not Sentry (TASK-032)
      'frame-ancestors': ["'none'"],
      'form-action': ["'self'"],
      'base-uri': ["'self'"],
      'object-src': ["'none'"],
    });
  });

  it('adds eval and websockets for the dev server only', () => {
    const csp = directives(pageCsp('n', { dev: true }));
    expect(csp['script-src']).toContain("'unsafe-eval'");
    expect(csp['connect-src']).toEqual(["'self'", 'ws:']);
  });
});

describe('API_CSP', () => {
  it('allows nothing at all — JSON needs nothing', () => {
    expect(API_CSP).toBe("default-src 'none'; frame-ancestors 'none'");
  });
});
