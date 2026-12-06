// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

/** TASK-027 — who a request comes from, as a keyed hash: never the address itself. */

async function load(secret = '') {
  vi.stubEnv('CLIENT_KEY_SECRET', secret);
  vi.resetModules();
  return import('@/lib/client-key');
}
const headers = (values: Record<string, string>) => new Headers(values);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('clientAddress', () => {
  it('takes the first x-forwarded-for entry (Vercel’s), else x-real-ip, else "local"', async () => {
    const { clientAddress } = await load();
    expect(clientAddress(headers({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }))).toBe(
      '203.0.113.7',
    );
    expect(clientAddress(headers({ 'x-real-ip': ' 198.51.100.2 ' }))).toBe('198.51.100.2');
    expect(clientAddress(headers({}))).toBe('local');
    expect(clientAddress(headers({ 'x-forwarded-for': 'not-an-ip; drop table' }))).toBe('local');
  });

  it('groups IPv6 by its /64, so rotating within one network doesn’t reset the limits', async () => {
    const { clientAddress } = await load();
    const a = clientAddress(headers({ 'x-forwarded-for': '2001:db8:aa:bb:1:2:3:4' }));
    const b = clientAddress(headers({ 'x-forwarded-for': '2001:db8:aa:bb:ffff::9' }));
    const c = clientAddress(headers({ 'x-forwarded-for': '[2001:DB8:AA:CC::1]' }));
    expect(a).toBe('2001:0db8:00aa:00bb::/64');
    expect(b).toBe(a);
    expect(c).toBe('2001:0db8:00aa:00cc::/64');
    expect(clientAddress(headers({ 'x-forwarded-for': '::1' }))).toBe('0000:0000:0000:0000::/64');
  });
});

describe('clientKey', () => {
  it('is an HMAC — never the address — and depends on the secret', async () => {
    const h = headers({ 'x-forwarded-for': '203.0.113.7' });
    const dev = (await load()).clientKey(h);
    const prod = (await load('s'.repeat(32))).clientKey(h);
    const other = (await load('t'.repeat(32))).clientKey(h);
    for (const key of [dev, prod, other]) {
      expect(key).toMatch(/^[0-9a-f]{64}$/);
      expect(key).not.toContain('203');
    }
    expect(new Set([dev, prod, other]).size).toBe(3);
    // Stable for the same client and secret; different for another client.
    expect((await load('s'.repeat(32))).clientKey(h)).toBe(prod);
    expect(
      (await load('s'.repeat(32))).clientKey(headers({ 'x-forwarded-for': '203.0.113.8' })),
    ).not.toBe(prod);
  });
});
