// @vitest-environment node
import { describe, expect, it } from 'vitest';
import config from '../next.config';

/**
 * TASK-028 AC6 — the fixed security headers every response gets (next.config.ts). The CSP is per
 * request, built by the proxy (TASK-029) — see tests/csp.test.ts and tests/proxy.test.ts.
 */

describe('security headers', () => {
  it('sends HSTS, nosniff, no framing, a referrer policy, permissions and COOP — and no CORS', async () => {
    const rules = await config.headers!();
    const all = rules.find((rule) => rule.source === '/:path*');
    expect(all).toBeDefined();
    const headers = Object.fromEntries(
      all!.headers.map(({ key, value }) => [key.toLowerCase(), value]),
    );
    expect(headers['strict-transport-security']).toMatch(/max-age=\d{8,}/);
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['permissions-policy']).toMatch(/camera=\(\)/);
    expect(headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(Object.keys(headers)).not.toContain('access-control-allow-origin');
  });

  it('leaves the Content-Security-Policy to the proxy — a second, fixed one would be enforced too (TASK-029)', async () => {
    const rules = await config.headers!();
    const keys = rules.flatMap((rule) => rule.headers.map(({ key }) => key.toLowerCase()));
    expect(keys).not.toContain('content-security-policy');
  });
});
