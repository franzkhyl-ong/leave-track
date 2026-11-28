// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * lib/auth/supabase.ts fails closed (TASK-019): without both Supabase settings there is no auth
 * client, so nobody can be signed in. lib/env caches its result, so each case re-imports.
 */

vi.mock('server-only', () => ({}));

async function load(env: Record<string, string>) {
  for (const key of ['SUPABASE_URL', 'SUPABASE_ANON_KEY']) vi.stubEnv(key, '');
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  vi.resetModules();
  return import('@/lib/auth/supabase');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('Supabase Auth client', () => {
  it.each([
    ['nothing set', {}],
    ['only the URL', { SUPABASE_URL: 'http://127.0.0.1:54321' }],
    ['only the key', { SUPABASE_ANON_KEY: 'anon-key-0123456789abcdef' }],
  ])('is unavailable with %s', async (_, env) => {
    const { getAuthClient, isSignInConfigured } = await load(env);
    expect(getAuthClient()).toBeNull();
    expect(isSignInConfigured()).toBe(false);
  });

  it('is available with both, and keeps no Supabase session of its own', async () => {
    const { getAuthClient, isSignInConfigured } = await load({
      SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_ANON_KEY: 'anon-key-0123456789abcdef',
    });
    const client = getAuthClient();
    expect(client).not.toBeNull();
    expect(isSignInConfigured()).toBe(true);
    // No stored session: verifying a code must never leave Supabase tokens behind.
    expect((await client!.auth.getSession()).data.session).toBeNull();
  });
});
