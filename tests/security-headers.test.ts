// @vitest-environment node
import { describe, expect, it } from 'vitest';
import config from '../next.config';

/** TASK-028 AC6 — the security headers every response gets (next.config.ts), checked. */

describe('security headers', () => {
  it('sends CSP, HSTS, nosniff, no framing, a referrer policy, permissions and COOP — and no CORS', async () => {
    const rules = await config.headers!();
    const all = rules.find((rule) => rule.source === '/:path*');
    expect(all).toBeDefined();
    const headers = Object.fromEntries(
      all!.headers.map(({ key, value }) => [key.toLowerCase(), value]),
    );
    expect(headers['content-security-policy']).toMatch(/default-src 'self'/);
    expect(headers['content-security-policy']).toMatch(/frame-ancestors 'none'/);
    expect(headers['content-security-policy']).toMatch(/object-src 'none'/);
    expect(headers['strict-transport-security']).toMatch(/max-age=\d{8,}/);
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headers['permissions-policy']).toMatch(/camera=\(\)/);
    expect(headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(Object.keys(headers)).not.toContain('access-control-allow-origin');
  });
});
